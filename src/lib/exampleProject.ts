/*
 * lib/exampleProject.ts — the bundled demo project (BDF spec 0.2 §7 scenario),
 * embedded as the default project loaded on first run. This is the same
 * Audience-Demo example shipped with the validator: a gated diplomatic check
 * in region_north linking cross-module to region_south.
 *
 * Loading it on mount keeps the prototype self-demonstrating with no file
 * picker needed; Import replaces it with real files from disk.
 */

import type { ProjectFiles, ManifestFile, TemplateFile, LibraryFile, ContentFile } from '@/types/bdf'

const manifest: ManifestFile = {
  "kind": "manifest",
  "format": "bdf",
  "version": "0.2",
  "project": "Audience Demo",
  "template": "template/types.bdf.json",
  "libraries": [
    "library/core_lib.bdf.json"
  ],
  "content": [
    {
      "module_id": "region_north",
      "path": "content/region_north.bdf.json",
      "load_mode": "eager"
    },
    {
      "module_id": "region_south",
      "path": "content/region_south.bdf.json",
      "load_mode": "lazy"
    }
  ],
  "collision_policy": "error",
  "locales": [
    "en"
  ],
  "export": {
    "mode": "monolithic",
    "out": "export/game.bdfdb",
    "strip_template": true
  }
} as ManifestFile

const template = {
  "kind": "template",
  "format": "bdf",
  "version": "0.2",
  "module": "core_template",
  "variable_types": {
    "Attribute": {
      "base": "number",
      "min": 1,
      "max": 20,
      "label_bands": [
        {
          "min": 1,
          "max": 5,
          "label": "Feeble"
        },
        {
          "min": 16,
          "max": 20,
          "label": "Mighty"
        }
      ]
    },
    "Competency": {
      "base": "number",
      "min": 0,
      "max": 20
    },
    "FactionStanding": {
      "base": "enum",
      "ordered": true,
      "members": [
        "Exiled",
        "Hostile",
        "Neutral",
        "Accepted",
        "Honored"
      ]
    },
    "Modifier": {
      "base": "bool"
    },
    "Flag": {
      "base": "bool"
    }
  },
  "check_presets": {
    "white": {
      "resolution": "2d6",
      "persistence": "retryable"
    },
    "red": {
      "resolution": "2d6",
      "persistence": "one_shot"
    },
    "passive": {
      "resolution": "passive",
      "persistence": "retryable"
    }
  },
  "asset_types": [
    "Character",
    "Item",
    "Location"
  ]
  // 0.2 legacy string[] form on purpose — compose()/normalizeTemplate migrates
  // it to the 0.3 object-map at load, exercising that path.
} as unknown as TemplateFile

const coreLib: LibraryFile = {
  "kind": "library",
  "format": "bdf",
  "version": "0.2",
  "module": "core_lib",
  "assets": [
    {
      "id": 1,
      "type": "Character",
      "external_id": "pc_main",
      "fields": [
        {
          "title": "FirstName",
          "value": "Aldric",
          "type": "Text"
        },
        {
          "title": "LastName",
          "value": "Vane",
          "type": "Text"
        },
        {
          "title": "Nickname",
          "value": "Ald",
          "type": "Text"
        },
        {
          "title": "Title",
          "value": "High Chancellor",
          "type": "Text"
        }
      ]
    },
    {
      "id": 50,
      "type": "Item",
      "external_id": "guild_seal",
      "fields": [
        {
          "title": "DisplayName",
          "value": "Mages' Guild Seal",
          "type": "Text"
        }
      ]
    },
    {
      "id": 90,
      "type": "Character",
      "external_id": "npc_borin",
      "fields": [
        {
          "title": "DisplayName",
          "value": "Magister Borin",
          "type": "Text"
        },
        {
          "title": "Title",
          "value": "Magister",
          "type": "Text"
        }
      ]
    },
    {
      "id": 91,
      "type": "Character",
      "external_id": "npc_dock_warden",
      "fields": [
        {
          "title": "DisplayName",
          "value": "Dock Warden",
          "type": "Text"
        }
      ]
    }
  ],
  "variables": [
    {
      "name": "attr.strength",
      "of_type": "Attribute",
      "default": 12,
      "scope": "global"
    },
    {
      "name": "attr.agility",
      "of_type": "Attribute",
      "default": 10,
      "scope": "global"
    },
    {
      "name": "social.diplomatic",
      "of_type": "Competency",
      "default": 6,
      "scope": "global"
    },
    {
      "name": "social.aggressive",
      "of_type": "Competency",
      "default": 3,
      "scope": "global"
    },
    {
      "name": "faction.mages_guild",
      "of_type": "FactionStanding",
      "default": "Neutral",
      "scope": "global"
    },
    {
      "name": "mod.drunk",
      "of_type": "Modifier",
      "default": false,
      "scope": "global"
    },
    {
      "name": "mod.poisoned",
      "of_type": "Modifier",
      "default": false,
      "scope": "global"
    },
    {
      "name": "flag.has_met_borin",
      "of_type": "Flag",
      "default": false,
      "scope": "global"
    },
    {
      "name": "flag.attempted_diplomacy",
      "of_type": "Flag",
      "default": false,
      "scope": "global"
    }
  ],
  "computed_variables": [
    {
      "name": "social.diplomatic_effective",
      "type": "number",
      "expression": "social.diplomatic + (mod.drunk ? -2 : 0)"
    },
    {
      "name": "attr.agility_effective",
      "type": "number",
      "expression": "attr.agility - (mod.drunk ? 3 : 0) - (mod.poisoned ? 2 : 0)"
    }
  ],
  "resolution_models": [
    {
      "name": "2d6",
      "roll_fn": "2d6",
      "auto_success": "double-6",
      "auto_fail": "double-1",
      "label": "Active (2d6)"
    },
    {
      "name": "passive",
      "roll_fn": "none",
      "auto_success": "",
      "auto_fail": "",
      "label": "Passive (+6)"
    }
  ]
} as LibraryFile

const regionNorth: ContentFile = {
  "kind": "content",
  "format": "bdf",
  "version": "0.2",
  "module": "region_north",
  "base_id": 1,
  "conversations": [
    {
      "id": 100,
      "title": "Audience with Magister Borin",
      "root_entry_id": 1200,
      "entries": [
        {
          "id": 1200,
          "conversation_id": 100,
          "speaker_module": "core_lib",
          "speaker_ref": 90,
          "role": "line",
          "is_root": true,
          "fields": [
            {
              "title": "DialogueText",
              "value": "{flag.has_met_borin: Back again, {pc.Title} {pc.LastName}. | You must be {pc.Title} {pc.LastName}.}",
              "type": "Text"
            }
          ],
          "effect": "flag.has_met_borin = true",
          "link_policy": "collect_valid",
          "outgoing_links": [
            {
              "id": 9001,
              "origin_conversation_id": 100,
              "origin_entry_id": 1200,
              "destination_conversation_id": 100,
              "destination_entry_id": 1204,
              "priority": "High"
            },
            {
              "id": 9002,
              "origin_conversation_id": 100,
              "origin_entry_id": 1200,
              "destination_conversation_id": 100,
              "destination_entry_id": 1206,
              "priority": "Normal"
            }
          ]
        },
        {
          "id": 1204,
          "conversation_id": 100,
          "speaker_module": "core_lib",
          "speaker_ref": 1,
          "role": "choice",
          "visibility": "locked",
          "fields": [
            {
              "title": "MenuText",
              "value": "[Diplomatic] Surely we can reach an arrangement, Magister?",
              "type": "Text"
            },
            {
              "title": "DialogueText",
              "value": "Surely we can reach an arrangement, Magister?",
              "type": "Text"
            }
          ],
          "condition": "flag.has_met_borin and faction.mages_guild != 'Exiled' and has_item('guild_seal')",
          "check": {
            "input": "social.diplomatic_effective",
            "resolution": "2d6",
            "difficulty": "12 + (mod.drunk ? 2 : 0)",
            "persistence": "retryable",
            "on_success": 9101,
            "on_failure": 9102
          },
          "effect": "flag.attempted_diplomacy = true",
          "outgoing_links": [
            {
              "id": 9101,
              "origin_conversation_id": 100,
              "origin_entry_id": 1204,
              "destination_conversation_id": 100,
              "destination_entry_id": 1210,
              "priority": "High"
            },
            {
              "id": 9102,
              "origin_conversation_id": 100,
              "origin_entry_id": 1204,
              "destination_conversation_id": 100,
              "destination_entry_id": 1250,
              "priority": "High"
            }
          ]
        },
        {
          "id": 1206,
          "conversation_id": 100,
          "speaker_module": "core_lib",
          "speaker_ref": 1,
          "role": "choice",
          "visibility": "hide",
          "fields": [
            {
              "title": "MenuText",
              "value": "Invoke your guild privileges.",
              "type": "Text"
            }
          ],
          "condition": "faction.mages_guild >= 'Accepted'",
          "outgoing_links": [
            {
              "id": 9201,
              "origin_conversation_id": 100,
              "origin_entry_id": 1206,
              "destination_conversation_id": 100,
              "destination_entry_id": 1210,
              "priority": "Normal"
            }
          ]
        },
        {
          "id": 1210,
          "conversation_id": 100,
          "speaker_module": "core_lib",
          "speaker_ref": 90,
          "role": "line",
          "fields": [
            {
              "title": "DialogueText",
              "value": "...Very well. We have terms. Take this to the docks.",
              "type": "Text"
            }
          ],
          "effect": "faction.mages_guild = 'Accepted'",
          "outgoing_links": [
            {
              "id": 9301,
              "origin_conversation_id": 100,
              "origin_entry_id": 1210,
              "destination_module": "region_south",
              "destination_conversation_id": 200,
              "destination_entry_id": 2000,
              "priority": "Normal"
            }
          ]
        },
        {
          "id": 1250,
          "conversation_id": 100,
          "speaker_module": "core_lib",
          "speaker_ref": 90,
          "role": "line",
          "ends_conversation": true,
          "fields": [
            {
              "title": "DialogueText",
              "value": "Your charm is wasted here.",
              "type": "Text"
            }
          ],
          "outgoing_links": []
        }
      ]
    }
  ]
} as ContentFile

const regionSouth: ContentFile = {
  "kind": "content",
  "format": "bdf",
  "version": "0.2",
  "module": "region_south",
  "base_id": 1,
  "conversations": [
    {
      "id": 200,
      "title": "At the Docks",
      "root_entry_id": 2000,
      "entries": [
        {
          "id": 2000,
          "conversation_id": 200,
          "speaker_module": "core_lib",
          "speaker_ref": 91,
          "role": "line",
          "is_root": true,
          "ends_conversation": true,
          "fields": [
            {
              "title": "DialogueText",
              "value": "{flag.attempted_diplomacy: The Magister sent word. | And who might you be?}",
              "type": "Text"
            }
          ],
          "outgoing_links": []
        }
      ]
    }
  ]
} as ContentFile

export const EXAMPLE_PROJECT: ProjectFiles = {
  manifest,
  template: { path: 'template/types.bdf.json', doc: template },
  libraries: [{ path: 'library/core_lib.bdf.json', doc: coreLib }],
  contents: [
    { module_id: 'region_north', path: 'content/region_north.bdf.json', doc: regionNorth },
    { module_id: 'region_south', path: 'content/region_south.bdf.json', doc: regionSouth },
  ],
}
