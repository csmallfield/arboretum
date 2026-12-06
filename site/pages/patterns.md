---
title: Branching patterns
nav: Overview
summary: The ten shapes most conversations are made of, a tutorial for each, and how to pick the one you need.
---

# Branching patterns

Most conversations are built from a handful of shapes. Each tutorial below builds one of them in the editor in five to ten minutes, plays it, and says when to use it and what it saves you from.

## Set up the project

The tutorials share a small project: *Lantern Ferry*, a river crossing at night, with Odile the ferrywoman. Do this once; every tutorial then adds its own conversation, so you can do them in any order.

1. Open [the editor](app/). Click **File ▾**, then **New project…**. Name it *Lantern Ferry*, leave **start from** on **Empty** and **where** on **In browser storage**, and click **Create**.
2. In the project tree, click the **⧉** icon on the **ENTITIES** line. The entities document opens.
3. Click **+ Entity**. Type *odile* as the **id**, keep the **type** **Character**, and click **Add**.
4. In the table, click Odile's **name** cell, type *Odile* and press <kbd>Tab</kbd>.
5. Click the first tab above the canvas (*A first conversation*) to go back to the canvas.

Each tutorial starts with **+** beside **DIALOGUE** in the project tree, which creates a new conversation. Its first Line is spoken by **pc** (the player) until you change the speaker to *odile*.

## The patterns

<div class="thumbs">
<a href="patterns/linear.md"><img src="img/patterns/linear/finished.png" alt="Three Lines in a row and an End" loading="lazy"><span class="tt">1. Linear</span><span class="td">Lines in sequence.</span></a>
<a href="patterns/fork-rejoin.md"><img src="img/patterns/fork-rejoin/finished.png" alt="A Choice whose two branches meet again" loading="lazy"><span class="tt">2. Fork and rejoin</span><span class="td">A choice whose branches meet again, remembered later.</span></a>
<a href="patterns/hub.md"><img src="img/patterns/hub/finished.png" alt="A Choice with answers returning to it" loading="lazy"><span class="tt">3. Hub and spoke</span><span class="td">A menu you return to; topics that disappear once asked.</span></a>
<a href="patterns/gated.md"><img src="img/patterns/gated/finished.png" alt="A Choice with gated options and an otherwise" loading="lazy"><span class="tt">4. Gated options</span><span class="td">Hidden and locked options, a price, otherwise.</span></a>
<a href="patterns/remembering.md"><img src="img/patterns/remembering/finished.png" alt="A Do node setting a variable and a Line reacting to it" loading="lazy"><span class="tt">5. Remembering</span><span class="td">Variables set by actions, read later anywhere.</span></a>
<a href="patterns/reactive-lines.md"><img src="img/patterns/reactive-lines/finished.png" alt="Three Lines with variants, a plural and a select" loading="lazy"><span class="tt">6. Reactive lines</span><span class="td">Variants, pick modes, placeholders, plural and select.</span></a>
<a href="patterns/select.md"><img src="img/patterns/select/finished.png" alt="Two Select nodes routing by weather and at random" loading="lazy"><span class="tt">7. Routing with Select</span><span class="td">If / else on state; random and sequence picks.</span></a>
<a href="patterns/checks.md"><img src="img/patterns/checks/finished-four.png" alt="A Check with four outcomes" loading="lazy"><span class="tt">8. Checks</span><span class="td">Skill checks, remembered results, more outcomes.</span></a>
<a href="patterns/call-jump.md"><img src="img/patterns/call-jump/finished.png" alt="A Call to a shared topic, a Select on its result and a Jump" loading="lazy"><span class="tt">9. Call and Jump</span><span class="td">Reuse a conversation with parameters and a result.</span></a>
<a href="patterns/player-opened.md"><img src="img/patterns/player-opened/finished.png" alt="A conversation whose start entry is on a Choice" loading="lazy"><span class="tt">10. Player-opened</span><span class="td">Start on a Choice: the player speaks first.</span></a>
</div>

## Which pattern do I need?

| You want… | Use | Instead of |
|---|---|---|
| Lines said one after another | [Linear](patterns/linear.md) | — |
| The player's answer to change the next few lines only | [Fork and rejoin](patterns/fork-rejoin.md) | copying the rest of the conversation into each branch |
| Questions the player may ask in any order | [Hub and spoke](patterns/hub.md) | a tree of every possible order |
| An option only some players can take | [Gated options](patterns/gated.md) | a separate menu per situation |
| A choice to matter in a later scene | [Remembering](patterns/remembering.md) | duplicating the later scene |
| Different words for the same moment | [Reactive lines](patterns/reactive-lines.md) | parallel branches with one line each |
| A different *next step* depending on state, or at random | [Routing with Select](patterns/select.md) | conditions on wires (BDF has none) |
| Success or failure decided by a skill or dice | [Checks](patterns/checks.md) | a Select with a hand-written roll |
| The same exchange in several conversations | [Call and Jump](patterns/call-jump.md) | copy and paste |
| The player to start the conversation | [Player-opened](patterns/player-opened.md) | an NPC line that only says "Yes?" |

The patterns combine: a hub's topics are often calls, a gated option often leads to a check, and nearly every pattern ends in reactive lines.
