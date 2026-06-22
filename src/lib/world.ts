/*
 * lib/world.ts — fixed world-plane constants (ported from Scriptyard's
 * boardStore). The world is a large fixed-size plane; pan/zoom is a CSS
 * transform on it, never real scrolling (see Canvas.module.css).
 */
export const WORLD_SIZE = 20000
export const WORLD_CENTER = WORLD_SIZE / 2
