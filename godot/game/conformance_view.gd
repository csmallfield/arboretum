# =============================================================================
# game/conformance_view.gd — "Run all permutations" inside the running game.
#
# Replays every case of res://data/branching_sampler.expected.json (generated
# by the TypeScript reference runtime) through BdfConformance.run_script, a few
# cases per frame so the window stays responsive, then shows pass/fail per
# conversation and the first differing line of each failure. One click tells
# you whether this Godot port plays the sampler exactly like the editor.
#
# Each case runs on its own fresh runtime: the session's runtime (and your
# edited state) is not touched.
# =============================================================================
extends VBoxContainer

signal back_requested

const UiTheme = preload("res://game/ui_theme.gd")
const BdfConformanceScript = preload("res://addons/bdf/bdf_conformance.gd")
const BdfProjectScript = preload("res://addons/bdf/bdf_project.gd")

const CASES_PER_FRAME: int = 6

var _status: Label
var _progress: ProgressBar
var _results: RichTextLabel

var _project: BdfProjectScript = null
var _cases: Array = []
var _index: int = 0
var _running: bool = false
var _per_conv: Dictionary = {}      # conversation -> [passed, total]
var _failures: Array = []


func _ready() -> void:
	size_flags_horizontal = Control.SIZE_EXPAND_FILL
	size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_theme_constant_override("separation", 12)
	var title: Label = Label.new()
	title.text = "Conformance — every recorded permutation"
	title.add_theme_font_size_override("font_size", 22)
	title.add_theme_color_override("font_color", UiTheme.ACCENT)
	add_child(title)
	_status = Label.new()
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	add_child(_status)
	_progress = ProgressBar.new()
	_progress.custom_minimum_size = Vector2(0, 14)
	_progress.show_percentage = false
	add_child(_progress)
	var panel: PanelContainer = PanelContainer.new()
	panel.size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_child(panel)
	_results = RichTextLabel.new()
	_results.bbcode_enabled = true
	_results.selection_enabled = true
	_results.scroll_active = true
	_results.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_results.add_theme_font_size_override("normal_font_size", 16)
	panel.add_child(_results)
	var back: Button = Button.new()
	back.text = "Back to list"
	back.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	back.pressed.connect(func() -> void: back_requested.emit())
	add_child(back)
	set_process(false)


## Begin replaying `expected_path` against the composed `project`.
func start(project: BdfProjectScript, expected_path: String) -> void:
	_project = project
	_cases = []
	_index = 0
	_per_conv = {}
	_failures = []
	_results.clear()
	var json: JSON = JSON.new()
	var text: String = FileAccess.get_file_as_string(expected_path)
	if text == "" or json.parse(text) != OK or typeof(json.data) != TYPE_DICTIONARY:
		_status.text = "Cannot read " + expected_path
		return
	_cases = json.data.get("cases", [])
	_progress.max_value = maxi(1, _cases.size())
	_progress.value = 0
	_running = true
	_status.text = "Running %d cases…" % _cases.size()
	set_process(true)


func _process(_delta: float) -> void:
	if not _running:
		set_process(false)
		return
	var stop: int = mini(_index + CASES_PER_FRAME, _cases.size())
	while _index < stop:
		var c: Dictionary = _cases[_index]
		_index += 1
		var conv: String = String(c.get("conversation", "?"))
		if not _per_conv.has(conv):
			_per_conv[conv] = [0, 0]
		_per_conv[conv][1] += 1
		var res: Dictionary = BdfConformanceScript.check_case(_project.model, c)
		if res["pass"]:
			_per_conv[conv][0] += 1
		else:
			_failures.append({"name": String(c.get("name", "?")), "diff": res["diff"]})
	_progress.value = _index
	_status.text = "Running… %d / %d" % [_index, _cases.size()]
	if _index >= _cases.size():
		_running = false
		set_process(false)
		_render()


func _render() -> void:
	var passed: int = _cases.size() - _failures.size()
	if _failures.is_empty():
		_status.text = "All %d cases match the reference runtime." % _cases.size()
		_status.add_theme_color_override("font_color", UiTheme.OK)
	else:
		_status.text = "%d of %d cases differ from the reference runtime." % [_failures.size(), _cases.size()]
		_status.add_theme_color_override("font_color", UiTheme.ERROR)
	var out: String = ""
	var order: Array = _project.conversation_keys()
	for k in _per_conv.keys():
		if not order.has(k):
			order.append(k)
	for conv in order:
		if not _per_conv.has(conv):
			continue
		var pc: Array = _per_conv[conv]
		var ok: bool = pc[0] == pc[1]
		out += "[color=%s]%s[/color]  %d/%d   %s\n" % [
			UiTheme.hex(UiTheme.OK if ok else UiTheme.ERROR), "PASS" if ok else "FAIL",
			pc[0], pc[1], UiTheme.esc(_project.conversation_title(conv))]
	for f in _failures:
		var d: Dictionary = f["diff"]
		out += "\n[b]%s[/b]\n  line %d\n  [color=%s]expected:[/color] %s\n  [color=%s]actual:  [/color] %s\n" % [
			UiTheme.esc(f["name"]), int(d["index"]),
			UiTheme.hex(UiTheme.MUTED), UiTheme.esc(String(d["expected"])),
			UiTheme.hex(UiTheme.ERROR), UiTheme.esc(String(d["actual"]))]
	out += "\n%d / %d passed\n" % [passed, _cases.size()]
	_results.append_text(out)
