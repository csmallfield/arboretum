# =============================================================================
# game/state_panel.gd — live, editable view of the runtime's state.
#
# The debugging half of the sample: every variable with an editor matched to
# its declared type (CheckBox / SpinBox / OptionButton / LineEdit), an
# inventory editor for the item ids the project references, "Reset state", and
# a toggleable runtime trace. Edits go straight into the shared BdfRuntime, so
# you can set up a situation and replay a conversation against it.
#
# refresh() updates values in place (without firing change signals) so the
# panel can follow the dialogue after every step without rebuilding.
# =============================================================================
extends VBoxContainer

signal state_edited

const UiTheme = preload("res://game/ui_theme.gd")
const BdfExprScript = preload("res://addons/bdf/bdf_expr.gd")
const BdfRuntimeScript = preload("res://addons/bdf/bdf_runtime.gd")

const TRACE_KINDS: Array = ["set", "skip", "branch", "event", "error", "check", "choice", "note"]

var runtime: BdfRuntimeScript = null

var _var_grid: GridContainer
var _inv_grid: GridContainer
var _add_item: LineEdit
var _trace_toggle: CheckButton
var _trace: RichTextLabel
var _editors: Dictionary = {}       # variable name -> Control
var _inv_editors: Dictionary = {}   # item id -> SpinBox
var _items: Array = []              # item ids shown in the inventory editor
var _trace_seen: int = 0


func _ready() -> void:
	size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_theme_constant_override("separation", 10)

	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	add_child(scroll)
	var body: VBoxContainer = VBoxContainer.new()
	body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	body.add_theme_constant_override("separation", 10)
	scroll.add_child(body)

	body.add_child(_heading("Variables"))
	_var_grid = GridContainer.new()
	_var_grid.columns = 2
	_var_grid.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_var_grid.add_theme_constant_override("h_separation", 10)
	_var_grid.add_theme_constant_override("v_separation", 6)
	body.add_child(_var_grid)

	body.add_child(_heading("Inventory"))
	_inv_grid = GridContainer.new()
	_inv_grid.columns = 2
	_inv_grid.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_inv_grid.add_theme_constant_override("h_separation", 10)
	body.add_child(_inv_grid)
	var add_row: HBoxContainer = HBoxContainer.new()
	body.add_child(add_row)
	_add_item = LineEdit.new()
	_add_item.placeholder_text = "item id"
	_add_item.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_add_item.text_submitted.connect(_on_add_item_submitted)
	add_row.add_child(_add_item)
	var add_btn: Button = Button.new()
	add_btn.text = "Add"
	add_btn.pressed.connect(_on_add_item)
	add_row.add_child(add_btn)

	var reset: Button = Button.new()
	reset.text = "Reset state"
	reset.tooltip_text = "Variables to their defaults, empty inventory, forget visits and one-shot checks"
	reset.pressed.connect(_on_reset)
	body.add_child(reset)

	_trace_toggle = CheckButton.new()
	_trace_toggle.text = "Show runtime trace"
	_trace_toggle.toggled.connect(_on_trace_toggled)
	body.add_child(_trace_toggle)
	_trace = RichTextLabel.new()
	_trace.bbcode_enabled = true
	_trace.fit_content = true
	_trace.selection_enabled = true
	_trace.visible = false
	_trace.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_trace.add_theme_font_size_override("normal_font_size", 14)
	body.add_child(_trace)


func _heading(text: String) -> Label:
	var l: Label = Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", 20)
	l.add_theme_color_override("font_color", UiTheme.ACCENT)
	return l


## Attach to a (new) runtime and rebuild every editor.
func bind(p_runtime: BdfRuntimeScript) -> void:
	runtime = p_runtime
	_items = runtime.referenced_items()
	for k in runtime.inventory.keys():
		if not _items.has(String(k)):
			_items.append(String(k))
	_trace.clear()
	_trace_seen = 0
	_rebuild_vars()
	_rebuild_inventory()
	refresh()


# =============================================================================
# === VARIABLES ===
# =============================================================================

func _var_type(var_name: String) -> String:
	var decl: Variant = runtime.model["variables"].get(var_name, null)
	if typeof(decl) == TYPE_DICTIONARY:
		return String(decl["type"])
	var v: Variant = runtime.vars.get(var_name, null)
	if typeof(v) == TYPE_BOOL:
		return "bool"
	if BdfExprScript.is_number(v):
		return "float"
	return "string"


func _members(var_name: String) -> Array:
	var decl: Variant = runtime.model["variables"].get(var_name, null)
	if typeof(decl) == TYPE_DICTIONARY and typeof(decl["members"]) == TYPE_ARRAY:
		return decl["members"]
	return []


func _rebuild_vars() -> void:
	for c in _var_grid.get_children():
		_var_grid.remove_child(c)
		c.queue_free()
	_editors.clear()
	for var_name in BdfExprScript.sorted_keys(runtime.vars):
		var l: Label = Label.new()
		l.text = var_name
		l.add_theme_color_override("font_color", UiTheme.MUTED)
		l.add_theme_font_size_override("font_size", 16)
		_var_grid.add_child(l)
		var ed: Control = _make_editor(var_name)
		ed.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		_var_grid.add_child(ed)
		_editors[var_name] = ed


func _make_editor(var_name: String) -> Control:
	var type: String = _var_type(var_name)
	var members: Array = _members(var_name)
	if type == "bool":
		var cb: CheckBox = CheckBox.new()
		cb.toggled.connect(_on_bool_toggled.bind(var_name))
		return cb
	if type == "int" or type == "float":
		var sb: SpinBox = SpinBox.new()
		sb.min_value = -1000000
		sb.max_value = 1000000
		sb.step = 1.0 if type == "int" else 0.01
		sb.allow_greater = true
		sb.allow_lesser = true
		sb.value_changed.connect(_on_number_changed.bind(var_name))
		return sb
	if type == "enum" and members.size() > 0:
		var ob: OptionButton = OptionButton.new()
		for m in members:
			ob.add_item(String(m))
		ob.item_selected.connect(_on_enum_selected.bind(var_name))
		return ob
	var le: LineEdit = LineEdit.new()
	le.text_changed.connect(_on_text_changed.bind(var_name))
	return le


func _on_bool_toggled(pressed: bool, var_name: String) -> void:
	runtime.set_var(var_name, pressed)
	state_edited.emit()


func _on_number_changed(value: float, var_name: String) -> void:
	runtime.set_var(var_name, value)
	state_edited.emit()


func _on_enum_selected(index: int, var_name: String) -> void:
	var members: Array = _members(var_name)
	if index >= 0 and index < members.size():
		runtime.set_var(var_name, members[index])
		state_edited.emit()


func _on_text_changed(text: String, var_name: String) -> void:
	runtime.set_var(var_name, text)
	state_edited.emit()


# =============================================================================
# === INVENTORY ===
# =============================================================================

func _rebuild_inventory() -> void:
	for c in _inv_grid.get_children():
		_inv_grid.remove_child(c)
		c.queue_free()
	_inv_editors.clear()
	for id in _items:
		var l: Label = Label.new()
		l.text = id
		l.add_theme_color_override("font_color", UiTheme.MUTED)
		l.add_theme_font_size_override("font_size", 16)
		_inv_grid.add_child(l)
		var sb: SpinBox = SpinBox.new()
		sb.min_value = 0
		sb.max_value = 999
		sb.step = 1
		sb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		sb.value_changed.connect(_on_item_changed.bind(id))
		_inv_grid.add_child(sb)
		_inv_editors[id] = sb


func _on_item_changed(value: float, id: String) -> void:
	if value <= 0.0:
		runtime.inventory.erase(id)
	else:
		runtime.inventory[id] = value
	state_edited.emit()


func _on_add_item_submitted(_text: String) -> void:
	_on_add_item()


func _on_add_item() -> void:
	var id: String = _add_item.text.strip_edges()
	if id == "":
		return
	_add_item.text = ""
	if not _items.has(id):
		_items.append(id)
		_rebuild_inventory()
	if not runtime.inventory.has(id):
		runtime.inventory[id] = 1.0
	refresh()
	state_edited.emit()


func _on_reset() -> void:
	runtime.reset_variables()
	runtime.reset_memory()
	runtime.inventory.clear()
	runtime.trace.append({"kind": "note", "message": "state reset from the panel", "entry_key": ""})
	refresh()
	state_edited.emit()


# =============================================================================
# === REFRESH ===
# =============================================================================

## Pull current values into the editors (no change signals), append new trace.
func refresh() -> void:
	if runtime == null:
		return
	var names: Array = BdfExprScript.sorted_keys(runtime.vars)
	if names.size() != _editors.size():
		_rebuild_vars()
	for var_name in names:
		if not _editors.has(var_name):
			continue
		var ed: Control = _editors[var_name]
		var v: Variant = runtime.vars[var_name]
		if ed is CheckBox:
			(ed as CheckBox).set_pressed_no_signal(BdfExprScript.truthy(v))
		elif ed is SpinBox:
			var sb: SpinBox = ed as SpinBox
			if not sb.get_line_edit().has_focus():
				var f: float = BdfExprScript.value_to_number(v)
				sb.set_value_no_signal(0.0 if is_nan(f) else f)
		elif ed is OptionButton:
			var ob: OptionButton = ed as OptionButton
			var idx: int = _members(var_name).find(BdfExprScript.to_text(v))
			if idx >= 0:
				ob.select(idx)
		elif ed is LineEdit:
			var le: LineEdit = ed as LineEdit
			if not le.has_focus():
				le.text = BdfExprScript.to_text(v)
	for id in _inv_editors.keys():
		var isb: SpinBox = _inv_editors[id]
		if not isb.get_line_edit().has_focus():
			var have: float = BdfExprScript.value_to_number(runtime.inventory.get(id, 0))
			isb.set_value_no_signal(0.0 if is_nan(have) else have)
	_append_trace()


func _append_trace() -> void:
	if _trace_seen > runtime.trace.size():
		_trace_seen = 0
		_trace.clear()
	while _trace_seen < runtime.trace.size():
		var t: Dictionary = runtime.trace[_trace_seen]
		_trace_seen += 1
		var kind: String = t["kind"]
		if not TRACE_KINDS.has(kind):
			continue
		var color: Color = UiTheme.MUTED
		if kind == "error":
			color = UiTheme.ERROR
		elif kind == "event":
			color = UiTheme.EVENT
		elif kind == "set":
			color = UiTheme.OK
		elif kind == "branch" or kind == "check":
			color = UiTheme.SPEAKER
		elif kind == "choice":
			color = UiTheme.PLAYER
		var where: String = String(t.get("entry_key", ""))
		_trace.append_text("[color=%s]%-6s[/color] [color=%s]%s[/color] %s\n" % [
			UiTheme.hex(color), kind, UiTheme.hex(UiTheme.MUTED), UiTheme.esc(where), UiTheme.esc(String(t["message"]))])


func _on_trace_toggled(on: bool) -> void:
	_trace.visible = on
