# =============================================================================
# game/ui_theme.gd — the sample game's dark theme, built in code.
#
# Kept in code (not a .tres) so the whole sample is readable as plain text and
# needs no editor round-trip. Colours and spacing live here; the screens only
# ask for semantic colours (speaker, player, muted, ...) through the constants.
# =============================================================================
extends RefCounted

const BG: Color = Color("#12151c")
const PANEL: Color = Color("#1a1e28")
const PANEL_LIGHT: Color = Color("#232937")
const BORDER: Color = Color("#2f3647")
const TEXT: Color = Color("#e3e6ee")
const MUTED: Color = Color("#8a93a6")
const ACCENT: Color = Color("#8fd3a6")
const SPEAKER: Color = Color("#e6c27a")
const PLAYER: Color = Color("#9ab8f0")
const EVENT: Color = Color("#c79af0")
const ERROR: Color = Color("#f08a8a")
const OK: Color = Color("#8fd3a6")
const WARN: Color = Color("#e6b35c")
const COMMAND: Color = Color("#7fc8d9")

const FONT_SIZE: int = 15


static func _box(color: Color, border: Color = Color(0, 0, 0, 0), radius: int = 8, pad: int = 10) -> StyleBoxFlat:
	var sb: StyleBoxFlat = StyleBoxFlat.new()
	sb.bg_color = color
	sb.border_color = border
	if border.a > 0.0:
		sb.set_border_width_all(1)
	sb.set_corner_radius_all(radius)
	sb.content_margin_left = pad
	sb.content_margin_right = pad
	sb.content_margin_top = pad * 0.6
	sb.content_margin_bottom = pad * 0.6
	return sb


static func build() -> Theme:
	var t: Theme = Theme.new()
	t.default_font_size = FONT_SIZE

	var bold: FontVariation = FontVariation.new()
	bold.base_font = ThemeDB.fallback_font
	bold.variation_embolden = 0.8
	var italic: FontVariation = FontVariation.new()
	italic.base_font = ThemeDB.fallback_font
	italic.variation_transform = Transform2D(Vector2(1, 0), Vector2(0.2, 1), Vector2(0, 0))

	# panels
	t.set_stylebox("panel", "Panel", _box(BG, Color(0, 0, 0, 0), 0, 0))
	t.set_stylebox("panel", "PanelContainer", _box(PANEL, BORDER, 10, 14))

	# labels and rich text
	t.set_color("font_color", "Label", TEXT)
	t.set_color("default_color", "RichTextLabel", TEXT)
	t.set_font("bold_font", "RichTextLabel", bold)
	t.set_font("italics_font", "RichTextLabel", italic)
	t.set_stylebox("normal", "RichTextLabel", _box(Color(0, 0, 0, 0), Color(0, 0, 0, 0), 0, 4))

	# buttons
	t.set_stylebox("normal", "Button", _box(PANEL_LIGHT, BORDER))
	t.set_stylebox("hover", "Button", _box(PANEL_LIGHT.lightened(0.08), ACCENT.darkened(0.3)))
	t.set_stylebox("pressed", "Button", _box(PANEL_LIGHT.darkened(0.2), ACCENT))
	t.set_stylebox("disabled", "Button", _box(PANEL.darkened(0.1), BORDER))
	t.set_stylebox("focus", "Button", _box(Color(0, 0, 0, 0), ACCENT))
	t.set_color("font_color", "Button", TEXT)
	t.set_color("font_hover_color", "Button", Color.WHITE)
	t.set_color("font_pressed_color", "Button", ACCENT)
	t.set_color("font_focus_color", "Button", Color.WHITE)
	t.set_color("font_disabled_color", "Button", MUTED.darkened(0.2))

	# inputs
	t.set_stylebox("normal", "LineEdit", _box(BG, BORDER, 6, 8))
	t.set_stylebox("focus", "LineEdit", _box(BG, ACCENT, 6, 8))
	t.set_color("font_color", "LineEdit", TEXT)
	t.set_stylebox("normal", "OptionButton", _box(PANEL_LIGHT, BORDER))
	t.set_stylebox("hover", "OptionButton", _box(PANEL_LIGHT.lightened(0.08), ACCENT.darkened(0.3)))
	t.set_stylebox("pressed", "OptionButton", _box(PANEL_LIGHT.darkened(0.2), ACCENT))
	t.set_stylebox("focus", "OptionButton", _box(Color(0, 0, 0, 0), ACCENT))
	t.set_color("font_color", "CheckBox", TEXT)
	t.set_color("font_color", "CheckButton", TEXT)

	# progress bar
	t.set_stylebox("background", "ProgressBar", _box(BG, BORDER, 6, 0))
	t.set_stylebox("fill", "ProgressBar", _box(ACCENT.darkened(0.25), Color(0, 0, 0, 0), 6, 0))

	# tabs
	t.set_stylebox("panel", "TabContainer", _box(PANEL, BORDER, 10, 10))
	t.set_stylebox("tab_selected", "TabContainer", _box(PANEL_LIGHT, ACCENT.darkened(0.3), 6, 8))
	t.set_stylebox("tab_unselected", "TabContainer", _box(PANEL, BORDER, 6, 8))
	t.set_stylebox("tab_hovered", "TabContainer", _box(PANEL_LIGHT, BORDER, 6, 8))
	t.set_color("font_selected_color", "TabContainer", ACCENT)
	t.set_color("font_unselected_color", "TabContainer", MUTED)
	t.set_color("font_hovered_color", "TabContainer", TEXT)
	# spin boxes share the LineEdit look
	t.set_stylebox("normal", "SpinBox", _box(BG, BORDER, 6, 4))

	t.set_constant("separation", "VBoxContainer", 8)
	t.set_constant("separation", "HBoxContainer", 8)
	return t


static func hex(c: Color) -> String:
	return "#" + c.to_html(false)


## Escape text for BBCode output.
static func esc(s: String) -> String:
	return s.replace("[", "[lb]")


## Give `control` keyboard focus on the next idle frame — if it still exists by
## then. Controls are rebuilt on every step, so a deferred grab_focus can
## otherwise land on a button that has already been removed.
static func focus_later(control: Control) -> void:
	if control == null:
		return
	(func() -> void:
		if is_instance_valid(control) and control.is_inside_tree() and control.is_visible_in_tree():
			control.grab_focus()
	).call_deferred()
