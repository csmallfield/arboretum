# =============================================================================
# bdf_program.gd — a loaded JSON pack, shared by every runtime that plays it
# (spec §10.3). Mirrors src/bdf4/program.ts and the reading half of pack.ts.
#
#   index.json                        read once: the schema's runtime subset, the
#                                     authored entities, address → conversation uid,
#                                     the dispatch index, uid → conversation uid, rules
#   chunks/<conversation uid>.json    read the first time the conversation is entered
#   strings/<locale>/<uid>.json       read the first time one of its lines is shown
#
# Every expression and text in a pack is already compiled (spec §10.3.1), so
# loading is only parsing JSON and indexing nodes: there is no expression
# parser anywhere in this addon. A program holds no game or dialogue state.
#
#   var program := BdfProgram.new()
#   if not program.load_dir("res://data/wayside.bdfpack"):
#       push_error(program.load_error)
#
# load_files({ "index.json": text, "chunks/c_….json": text, … }) loads a pack
# held in memory instead. content_hash is the SHA-256 of index.json's text,
# the save blob's `content`.
# =============================================================================
class_name BdfProgram
extends RefCounted

const PACK_FORMAT: String = "bdf-pack"
const PACK_VERSION: int = 4
const UID_ALPHABET: String = "0123456789abcdefghjkmnpqrstvwxyz"

var index: Dictionary = {}
var load_error: String = ""
var content_hash: String = ""
var source_locale: String = "en"

# the schema, as the runtime reads it: each a Dictionary name → declaration, only ever looked up
# by name (keys are in ascending order in a pack, but nothing here depends on it); declared args
# and params are lists of {name, type}, in declaration order
var schema_enums: Dictionary = {}
var schema_variables: Dictionary = {}
var schema_functions: Dictionary = {}
var schema_commands: Dictionary = {}
var schema_check_models: Dictionary = {}
var schema_types: Dictionary = {}
var schema_rules: Dictionary = {}
## authored entities: id → declaration ({type, player?, fields?, variables?}), in pack order
var entities: Dictionary = {}
## the id of the entity flagged as player, or ""
var player: String = ""

var _dir: String = ""
var _files: Dictionary = {}            # in-memory pack: path → text
var _chunks: Dictionary = {}           # uid → loaded chunk Dictionary, or null when missing
var _strings: Dictionary = {}          # "locale/uid" → table Dictionary, or null
var _addresses: Dictionary = {}        # uid → address
var _types: Dictionary = {}            # type name → Ty


## Load a pack directory (res:// or an absolute path). false, with load_error, when it fails.
func load_dir(dir: String) -> bool:
	_dir = dir.trim_suffix("/")
	_files = {}
	var text: String = _read("index.json")
	if text == "":
		load_error = "%s has no index.json" % dir
		return false
	return _load_index(text)


## Load a pack held in memory: relative path → file text.
func load_files(files: Dictionary) -> bool:
	_dir = ""
	_files = files
	if not files.has("index.json"):
		load_error = "the pack has no index.json"
		return false
	return _load_index(files["index.json"])


func _load_index(text: String) -> bool:
	var parsed: Variant = JSON.parse_string(text)
	if typeof(parsed) != TYPE_DICTIONARY:
		load_error = "index.json is not a JSON object"
		return false
	var idx: Dictionary = parsed
	if idx.get("format", "") != PACK_FORMAT or int(idx.get("version", 0)) != PACK_VERSION:
		load_error = "index.json is not a %s version %d" % [PACK_FORMAT, PACK_VERSION]
		return false
	index = idx
	content_hash = text.sha256_text()
	source_locale = idx.get("source_locale", "en")
	var s: Dictionary = idx.get("schema", {})
	schema_enums = s.get("enums", {})
	schema_variables = s.get("variables", {})
	schema_functions = s.get("functions", {})
	schema_commands = s.get("commands", {})
	schema_check_models = s.get("check_models", {})
	schema_types = s.get("types", {})
	schema_rules = idx.get("rules", {})
	entities = idx.get("entities", {})
	player = ""
	for id in entities:
		if entities[id].get("player", false):
			player = id
			break
	_chunks = {}
	_strings = {}
	_types = {}
	_addresses = {}
	var convs: Dictionary = idx.get("conversations", {})
	for address in convs:
		_addresses[convs[address]] = address
	load_error = ""
	return true


func _read(path: String) -> String:
	if _dir == "":
		return _files.get(path, "")
	var full: String = _dir + "/" + path
	if not FileAccess.file_exists(full):
		return ""
	return FileAccess.get_file_as_string(full)


func _parse(path: String) -> Variant:
	var text: String = _read(path)
	if text == "":
		return null
	var v: Variant = JSON.parse_string(text)
	return v if typeof(v) == TYPE_DICTIONARY else null


static func is_uid(s: String, kind: String) -> bool:
	if s.length() != 12 or not s.begins_with(kind + "_"):
		return false
	for i in range(2, 12):
		if UID_ALPHABET.find(s[i]) < 0:
			return false
	return true


## A conversation uid from an address or a uid ("" when unknown).
func conversation_uid(ref: String) -> String:
	if is_uid(ref, "c"):
		return ref
	return index.get("conversations", {}).get(ref, "")


## A conversation's address from the index (no chunk is loaded); "" when unknown.
func address_of(uid: String) -> String:
	return _addresses.get(uid, "")


## The conversation with that uid: {chunk, nodes: uid → node, role_names: name → true}, or null.
func conversation(uid: String) -> Variant:
	if _chunks.has(uid):
		return _chunks[uid]
	var chunk: Variant = _parse("chunks/%s.json" % uid) if uid != "" else null
	var loaded: Variant = null
	if chunk != null:
		var nodes: Dictionary = {}
		for n in chunk.get("nodes", []):
			nodes[n["uid"]] = n
		var roles: Dictionary = {}
		for r in chunk.get("roles", {}):
			roles[r] = true
		loaded = {"chunk": chunk, "nodes": nodes, "role_names": roles}
	_chunks[uid] = loaded
	return loaded


## A type name as a Ty: bool, int, float, string, ref:<Type>, or an enum name; unknown otherwise.
func type(type_name: String) -> Dictionary:
	if _types.has(type_name):
		return _types[type_name]
	var ty: Dictionary = {"k": "unknown"}
	match type_name:
		"bool", "int", "float", "string":
			ty = {"k": type_name}
		_:
			if type_name.begins_with("ref:"):
				if schema_types.has(type_name.substr(4)):
					ty = {"k": "ref", "entity_type": type_name.substr(4)}
			elif schema_enums.has(type_name):
				ty = {"k": "enum", "name": type_name}
	_types[type_name] = ty
	return ty


## The compiled text of a line in a locale, falling back to the source locale (null if none).
func line_text(conv: Dictionary, line_uid: String, locale: String) -> Variant:
	var conv_uid: String = conv["chunk"]["uid"]
	var t: Variant = _strings_of(locale, conv_uid)
	if t != null and t.has(line_uid):
		return t[line_uid]
	t = _strings_of(source_locale, conv_uid)
	if t != null and t.has(line_uid):
		return t[line_uid]
	return null


func _strings_of(locale: String, conv_uid: String) -> Variant:
	var key: String = locale + "/" + conv_uid
	if not _strings.has(key):
		_strings[key] = _parse("strings/%s/%s.json" % [locale, conv_uid])
	return _strings[key]


## Does a memory key (§10.4) fit the pack: "uid" for a uid of a global conversation,
## "uid@<entity id>" for one of a per_partner conversation. "ok", "unknown_uid" or "bad_key".
func check_memory_key(key: String, entity_view: RefCounted) -> String:
	var at: int = key.find("@")
	var uid: String = key if at < 0 else key.substr(0, at)
	var uids: Dictionary = index.get("uids", {})
	if not uids.has(uid):
		return "unknown_uid"
	var home: Variant = conversation(uids[uid])
	var per_partner: bool = home != null and home["chunk"].get("memory", "global") == "per_partner"
	if at < 0:
		return "bad_key" if per_partner else "ok"
	return "ok" if per_partner and entity_view.entries.has(key.substr(at + 1)) else "bad_key"


## An enum member's declaration index (-1 if it is not a member).
func enum_index(enum_name: String, member: String) -> int:
	var e: Variant = schema_enums.get(enum_name, null)
	if e == null:
		return -1
	return (e.get("members", []) as Array).find(member)
