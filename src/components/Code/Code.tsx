/*
 * components/Code/Code.tsx — syntax-coloured expressions and texts.
 *
 * <Expr src> colours an expression; <Text src> shows a line's text with its
 * {placeholders} coloured as expressions. Display only (lib/exprTokens.ts);
 * colours are tokens (Code.module.css), so both themes read well.
 */

import { memo } from 'react'
import { exprTokens, textTokens, type Token } from '@/lib/exprTokens'
import styles from './Code.module.css'

function Tokens({ tokens }: { tokens: Token[] }) {
  return <>{tokens.map((t, i) => (t.k === 'plain' || t.k === 'lit' ? t.t : <span key={i} className={styles[t.k]}>{t.t}</span>))}</>
}

export const Expr = memo(function Expr({ src, className }: { src: string; className?: string }) {
  return <code className={`${styles.expr} ${className ?? ''}`}><Tokens tokens={exprTokens(src)} /></code>
})

export const Text = memo(function Text({ src, className }: { src: string; className?: string }) {
  return <span className={`${styles.text} ${className ?? ''}`}><Tokens tokens={textTokens(src)} /></span>
})
