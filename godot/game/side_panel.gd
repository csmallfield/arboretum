# =============================================================================
# game/side_panel.gd — how the game reaches dialogue (spec §8, §10.10, §10.12).
#
#   Talk      every entity that can speak (types with speaks: true, the player
#             excepted), authored and registered. "Talk" asks dispatch —
#             runtime.find(entity, "talk") — which conversation that entity has
#             right now (shown beside the name) and starts it with the entity as
#             partner; "Bark" plays runtime.bark(entity, "bark") beside whatever runs.
#             Generated NPC: register a pedlar the game made up (persistent or
#             ephemeral), talk to it through the generic conversations, unregister it.
#   Start     every conversation that can be started directly (scenes and barks;
#             topics are only called or included, logic graphs only run), with a
#             partner and roles picked from the entities of the declared types.
#   Events    the event-system corner: evaluate() rules and run() a logic graph
#             with no dialogue running — the game's own systems sharing BDF's
#             conditions and decision graphs.
#
# Built in code; refresh() is called by main.gd whenever state may have changed.
# =============================================================================
extends TabContainer

const UiTheme = preload("res://game/ui_theme.gd")

var controller: Node = null       # main.gd

var _talk_box: VBoxContainer
var _start_box: VBoxContainer
var _events_box: VBoxContainer
var _ephemeral: CheckBox
var _event_result: RichTextLabel
var _seller: OptionButton
var _who: OptionButton


func _ready() -> void:
	custom_minimum_size = Vector2(300, 0)
	_ephemeral = CheckBox.new()
	_ephemeral.text = "ephemeral"
	_ephemeral.focus_mode = Control.FOCUS_NONE
	_ephemeral.tooltip_text = "Ephemeral entities are the game's: never in the save blob (the game registers them again before loading)."
	_talk_box = _tab("Talk")
	_start_box = _tab("Start")
	_events_box = _tab("Events")


func _tab(title: String) -> VBoxContainer:
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.name = title
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	add_child(scroll)
	var box: VBoxContainer = VBoxContainer.new()
	box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	box.add_theme_constant_override("separation", 6)
	scroll.add_child(box)
	return box


static func _clear(box: Control) -> void:
	for c in box.get_children():
		box.remove_child(c)
		c.queue_free()


func _label(parent: Control, text: String, color: Color = UiTheme.MUTED, font_size: int = 0) -> Label:
	var l: Label = Label.new()
	l.text = text
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.add_theme_color_override("font_color", color)
	if font_size > 0:
		l.add_theme_font_size_override("font_size", font_size)
	parent.add_child(l)
	return l


## A one-line label that is cut with an ellipsis instead of widening the panel.
func _line(parent: Control, text: String, color: Color = UiTheme.TEXT, font_size: int = 0) -> Label:
	var l: Label = Label.new()
	l.text = text
	l.clip_text = true
	l.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	l.add_theme_color_override("font_color", color)
	if font_size > 0:
		l.add_theme_font_size_override("font_size", font_size)
	parent.add_child(l)
	return l


func _button(parent: Control, text: String, callback: Callable) -> Button:
	var b: Button = Button.new()
	b.text = text
	b.focus_mode = Control.FOCUS_NONE
	b.pressed.connect(callback)
	parent.add_child(b)
	return b


## Rebuild the lists from the runtime's entities and the pack.
func refresh() -> void:
	if controller == null or controller.runtime == null:
		return
	_refresh_talk()
	_refresh_start()
	if _events_box.get_child_count() == 0:
		_build_events()
	_refresh_pickers()


func _refresh_talk() -> void:
	if _ephemeral.get_parent() != null:
		_ephemeral.get_parent().remove_child(_ephemeral)
	_clear(_talk_box)
	var rt: RefCounted = controller.runtime
	_label(_talk_box, "Who is here — dispatch picks what they say.")
	for entity_id in controller.speakers():
		var found: Variant = controller.peek_talk(entity_id)
		var row: HBoxContainer = HBoxContainer.new()
		_talk_box.add_child(row)
		var info: VBoxContainer = VBoxContainer.new()
		info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		info.add_theme_constant_override("separation", 0)
		row.add_child(info)
		var registered: bool = rt.entities.registered.has(entity_id)
		var shown: Label = _line(info, controller.display_name(entity_id) + ("  · generated%s" % (", ephemeral" if rt.entities.is_ephemeral(entity_id) else "") if registered else ""))
		shown.tooltip_text = entity_id
		_line(info, "→ " + (String(found["conversation"]) if found != null else "nothing to say"), UiTheme.MUTED, 12)
		var talk: Button = _button(row, "Talk", func() -> void: controller.talk_to(entity_id))
		talk.disabled = found == null
		_button(row, "Bark", func() -> void: controller.bark(entity_id))
		if registered:
			_button(row, "×", func() -> void: controller.unregister_generated(entity_id)).tooltip_text = "unregister()"
	_talk_box.add_child(HSeparator.new())
	var gen: HBoxContainer = HBoxContainer.new()
	_label(_talk_box, "Generated NPC — the game makes up a pedlar and registers it.")
	_talk_box.add_child(gen)
	_button(gen, "Register a pedlar", func() -> void: controller.register_generated(_ephemeral.button_pressed))
	gen.add_child(_ephemeral)


func _refresh_start() -> void:
	_clear(_start_box)
	_label(_start_box, "Start a conversation directly (scenes and barks).")
	for item in controller.startable():
		var b: Button = _button(_start_box, item["label"], func() -> void: controller.start_conversation(item["address"], item["options"]))
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.clip_text = true
		b.tooltip_text = item["address"]


func _build_events() -> void:
	_label(_events_box, "The event system asks BDF, with no dialogue needed.")
	_button(_events_box, "evaluate raid_news()", func() -> void: _show_event(controller.evaluate_rule("raid_news", {})))
	_seller = _picker_row("seller")
	_button(_events_box, "evaluate haggle_bonus(seller)", func() -> void: _show_event(controller.evaluate_rule("haggle_bonus", {"seller": _picked(_seller)})))
	_who = _picker_row("partner")
	_button(_events_box, "run inn/raid_reaction", func() -> void: _show_event(controller.run_logic("inn/raid_reaction", {"partner": _picked(_who)})))
	_label(_events_box, "Change raid.stage in the World panel and ask again.")
	var panel: PanelContainer = PanelContainer.new()
	panel.custom_minimum_size = Vector2(0, 170)
	_events_box.add_child(panel)
	_event_result = RichTextLabel.new()
	_event_result.bbcode_enabled = true
	_event_result.scroll_following = true
	_event_result.add_theme_font_size_override("normal_font_size", 13)
	panel.add_child(_event_result)


func _picker_row(label_text: String) -> OptionButton:
	var row: HBoxContainer = HBoxContainer.new()
	_events_box.add_child(row)
	var l: Label = Label.new()
	l.text = label_text
	l.custom_minimum_size = Vector2(70, 0)
	l.add_theme_color_override("font_color", UiTheme.MUTED)
	row.add_child(l)
	var o: OptionButton = OptionButton.new()
	o.focus_mode = Control.FOCUS_NONE
	o.clip_text = true
	o.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(o)
	return o


func _refresh_pickers() -> void:
	for picker in [_seller, _who]:
		var o: OptionButton = picker
		var keep: String = _picked(o)
		o.clear()
		for entity_id in controller.speakers():
			o.add_item(entity_id)
			if entity_id == keep:
				o.select(o.item_count - 1)


static func _picked(o: OptionButton) -> String:
	return o.get_item_text(o.selected) if o != null and o.selected >= 0 else ""


func _show_event(text: String) -> void:
	_event_result.append_text(text + "\n")


func event_text() -> String:
	return _event_result.get_parsed_text() if _event_result != null else ""
