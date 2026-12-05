# =============================================================================
# game/main.gd — the BDF sample player: root of main.tscn, builds the UI in code.
#
# A minimal "game" around the reusable runtime in addons/bdf/:
#   - a conversation list for the loaded project (the bundled Branching
#     Sampler by default, or any .bdf.json bundle / engine export via
#     "Open project…");
#   - the dialogue view (game/dialogue_view.gd);
#   - the state panel (game/state_panel.gd): variables, inventory, reset, trace;
#   - "Run all permutations" (game/conformance_view.gd), enabled for the sampler.
#
# ONE BdfRuntime lives for the whole session, so global variables persist from
# one conversation to the next (sampler conversations 05 and 07 rely on it);
# conversation-scoped variables reset whenever a conversation starts, as the
# format specifies. Loading another project starts a fresh runtime.
# =============================================================================
extends Control

const UiTheme = preload("res://game/ui_theme.gd")
const BdfProjectScript = preload("res://addons/bdf/bdf_project.gd")
const BdfRuntimeScript = preload("res://addons/bdf/bdf_runtime.gd")
const DialogueView = preload("res://game/dialogue_view.gd")
const StatePanel = preload("res://game/state_panel.gd")
const ConformanceView = preload("res://game/conformance_view.gd")

const SAMPLER_PATH: String = "res://data/branching_sampler.bundle.bdf.json"
const EXPECTED_PATH: String = "res://data/branching_sampler.expected.json"

var project: BdfProjectScript = null
var runtime: BdfRuntimeScript = null
var is_sampler: bool = false

var _project_label: Label
var _list_btn: Button
var _conformance_btn: Button
var _list_view: ScrollContainer
var _list_box: VBoxContainer
var _message: Label
var _dialogue: DialogueView
var _conformance: ConformanceView
var _state: StatePanel
var _file_dialog: FileDialog


func _ready() -> void:
	theme = UiTheme.build()
	_build_ui()
	load_project(SAMPLER_PATH)


# =============================================================================
# === LAYOUT ===
# =============================================================================

func _build_ui() -> void:
	var bg: Panel = Panel.new()
	bg.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(bg)

	var margin: MarginContainer = MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	for margin_side in ["margin_left", "margin_right", "margin_top", "margin_bottom"]:
		margin.add_theme_constant_override(margin_side, 16)
	add_child(margin)

	var root: VBoxContainer = VBoxContainer.new()
	root.add_theme_constant_override("separation", 12)
	margin.add_child(root)

	# top bar
	var bar: HBoxContainer = HBoxContainer.new()
	bar.add_theme_constant_override("separation", 10)
	root.add_child(bar)
	var title: Label = Label.new()
	title.text = "BDF Player"
	title.add_theme_font_size_override("font_size", 24)
	title.add_theme_color_override("font_color", UiTheme.ACCENT)
	bar.add_child(title)
	_project_label = Label.new()
	_project_label.add_theme_color_override("font_color", UiTheme.MUTED)
	_project_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_project_label.clip_text = true
	bar.add_child(_project_label)
	_list_btn = _bar_button(bar, "Conversations", _show_list)
	_bar_button(bar, "Open project…", _on_open_pressed)
	_conformance_btn = _bar_button(bar, "Run all permutations", _on_conformance_pressed)

	# body: main area | state panel
	var split: HSplitContainer = HSplitContainer.new()
	split.size_flags_vertical = Control.SIZE_EXPAND_FILL
	root.add_child(split)

	var main_area: VBoxContainer = VBoxContainer.new()
	main_area.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	main_area.size_flags_stretch_ratio = 2.0
	split.add_child(main_area)

	_message = Label.new()
	_message.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_message.add_theme_color_override("font_color", UiTheme.ERROR)
	_message.visible = false
	main_area.add_child(_message)

	_list_view = ScrollContainer.new()
	_list_view.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_list_view.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	main_area.add_child(_list_view)
	_list_box = VBoxContainer.new()
	_list_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_list_box.add_theme_constant_override("separation", 8)
	_list_view.add_child(_list_box)

	_dialogue = DialogueView.new()
	_dialogue.visible = false
	_dialogue.back_requested.connect(_show_list)
	_dialogue.state_changed.connect(_on_dialogue_state_changed)
	main_area.add_child(_dialogue)

	_conformance = ConformanceView.new()
	_conformance.visible = false
	_conformance.back_requested.connect(_show_list)
	main_area.add_child(_conformance)

	var side: PanelContainer = PanelContainer.new()
	side.custom_minimum_size = Vector2(360, 0)
	side.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	side.size_flags_stretch_ratio = 1.0
	split.add_child(side)
	_state = StatePanel.new()
	side.add_child(_state)

	_file_dialog = FileDialog.new()
	_file_dialog.file_mode = FileDialog.FILE_MODE_OPEN_FILE
	_file_dialog.access = FileDialog.ACCESS_FILESYSTEM
	_file_dialog.title = "Open a BDF project (bundle or engine export)"
	_file_dialog.filters = PackedStringArray(["*.json ; BDF project JSON"])
	_file_dialog.file_selected.connect(load_project)
	add_child(_file_dialog)


func _bar_button(parent: Control, text: String, callback: Callable) -> Button:
	var b: Button = Button.new()
	b.text = text
	b.focus_mode = Control.FOCUS_NONE     # keep Space/Enter for the dialogue
	b.pressed.connect(callback)
	parent.add_child(b)
	return b


# =============================================================================
# === PROJECT ===
# =============================================================================

func load_project(path: String) -> void:
	var p: BdfProjectScript = BdfProjectScript.new()
	if not p.load_file(path):
		_show_message("Could not open " + path + ":\n" + p.load_error)
		return
	project = p
	runtime = BdfRuntimeScript.new(project.model)
	is_sampler = path == SAMPLER_PATH
	var proj_name: Variant = project.model["manifest"].get("project", null)
	_project_label.text = "  " + (String(proj_name) if typeof(proj_name) == TYPE_STRING else path.get_file())
	_conformance_btn.disabled = not is_sampler
	_conformance_btn.tooltip_text = "" if is_sampler else "Only for the bundled Branching Sampler (it has recorded transcripts)"
	_message.visible = false
	if not project.errors.is_empty():
		_show_message("Loaded with notes:\n" + "\n".join(PackedStringArray(project.errors)))
	_state.bind(runtime)
	_rebuild_list()
	_show_list()


func _show_message(text: String) -> void:
	_message.text = text
	_message.visible = true


func _rebuild_list() -> void:
	for c in _list_box.get_children():
		_list_box.remove_child(c)
		c.queue_free()
	var hint: Label = Label.new()
	hint.text = "Pick a conversation. Global variables carry over between conversations; edit them on the right."
	hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	hint.add_theme_color_override("font_color", UiTheme.MUTED)
	_list_box.add_child(hint)
	var keys: Array = project.conversation_keys()
	if keys.is_empty():
		var none: Label = Label.new()
		none.text = "This project has no conversations."
		_list_box.add_child(none)
	for k in keys:
		var b: Button = Button.new()
		b.text = project.conversation_title(k)
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.custom_minimum_size = Vector2(0, 44)
		b.pressed.connect(_play.bind(k))
		_list_box.add_child(b)


# =============================================================================
# === SCREENS ===
# =============================================================================

func _show_only(view: Control) -> void:
	_list_view.visible = view == _list_view
	_dialogue.visible = view == _dialogue
	_conformance.visible = view == _conformance


func _show_list() -> void:
	_show_only(_list_view)
	_state.refresh()
	if _list_box.get_child_count() > 1:
		var first: Control = _list_box.get_child(1) as Control
		if first != null:
			first.grab_focus.call_deferred()


func _play(conv_key: String) -> void:
	_show_only(_dialogue)
	_dialogue.play(runtime, conv_key, project.conversation_title(conv_key))


func _on_dialogue_state_changed() -> void:
	_state.refresh()


func _on_open_pressed() -> void:
	_file_dialog.popup_centered_ratio(0.7)


func _on_conformance_pressed() -> void:
	if not is_sampler:
		return
	_show_only(_conformance)
	_conformance.start(project, EXPECTED_PATH)
