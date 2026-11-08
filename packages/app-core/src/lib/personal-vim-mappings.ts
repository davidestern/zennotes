// Personal Vim mappings (fork-only, not upstream).
//
// Ported from ~/.config/nvim/lua/config/keymaps.lua. Kept in its own file and
// registered with one call at the end of registerDisplayLineMotion() so that
// rebasing on upstream rarely conflicts. It must run after that function
// because upstream maps H/L to viewport top/bottom there; the last mapping
// registered wins.
//
// Key names follow @replit/codemirror-vim: nvim's <M-x> (Alt/Option) is <A-x>.
// On macOS, Option+letter is resolved to the physical key, so Option+g is
// <A-g>. The Swedish ö key reports e.code "Semicolon", which the library
// reduces to its last letter, so Option+ö arrives as <A-n>.

import { CodeMirror, Vim } from '@replit/codemirror-vim'
import type { EditorView } from '@codemirror/view'
import {
  cursorCharLeft,
  cursorCharRight,
  cursorGroupLeft,
  cursorGroupRight,
  cursorLineDown,
  cursorLineEnd,
  cursorLineStart,
  cursorLineUp,
  undo
} from '@codemirror/commands'

type Command = (view: EditorView) => boolean

let registered = false

function lineText(cm: unknown, line: number): string {
  return (cm as { getLine?: (n: number) => string }).getLine?.(line) ?? ''
}

/** nvim `g_`: last non-blank character of the line (codemirror-vim lacks it). */
function moveToLastNonBlank(
  cm: unknown,
  head: { line: number; ch: number },
  motionArgs: { repeat?: number }
): { line: number; ch: number } {
  const repeat = motionArgs.repeat || 1
  const last = (cm as { lastLine?: () => number }).lastLine?.() ?? head.line
  const line = Math.min(last, head.line + repeat - 1)
  const text = lineText(cm, line)
  const trimmed = text.replace(/\s+$/, '')
  return new CodeMirror.Pos(line, Math.max(0, trimmed.length - 1))
}

function insertAction(name: string, command: Command): string {
  const action = `zenPersonal_${name}`
  Vim.defineAction(action, (cm: unknown) => {
    const view = (cm as { cm6?: EditorView }).cm6
    if (view) command(view)
  })
  return action
}

function mapInsert(keys: string[], name: string, command: Command): void {
  const action = insertAction(name, command)
  for (const key of keys) {
    Vim.mapCommand(key, 'action', action, {}, { context: 'insert' })
  }
}

export function registerPersonalVimMappings(): void {
  if (registered) return
  registered = true

  // H / L: start / end of line (nvim: ^ and g_) in normal, visual, op-pending.
  Vim.defineMotion(
    'zenPersonalLastNonBlank',
    moveToLastNonBlank as unknown as Parameters<typeof Vim.defineMotion>[1]
  )
  for (const context of ['normal', 'visual', 'operatorPending'] as const) {
    Vim.mapCommand('H', 'motion', 'moveToFirstNonWhiteSpaceCharacter', {}, { context })
    Vim.mapCommand('L', 'motion', 'zenPersonalLastNonBlank', { inclusive: true }, { context })
  }

  // Visual `<` keeps the selection (nvim: <gv).
  Vim.noremap('<', '<gv', 'visual')

  // Ctrl-a selects the whole note (nvim: ggVG). Replaces Vim's increment.
  Vim.noremap('<C-a>', 'ggVG', 'normal')

  // Ctrl-Shift-h / l: start / end of line in normal mode (nvim: <Home> / <End>).
  for (const key of ['<C-S-H>', '<C-S-h>']) Vim.noremap(key, '0', 'normal')
  for (const key of ['<C-S-L>', '<C-S-l>']) Vim.noremap(key, '$', 'normal')

  // Insert-mode movement.
  mapInsert(['<C-h>', '<A-H>'], 'lineStart', cursorLineStart)
  mapInsert(['<C-l>', '<A-L>'], 'lineEnd', cursorLineEnd)
  mapInsert(['<C-S-J>', '<C-S-j>', '<A-j>'], 'lineDown', cursorLineDown)
  mapInsert(['<C-S-K>', '<C-S-k>', '<A-k>'], 'lineUp', cursorLineUp)
  mapInsert(['<A-g>'], 'charLeft', cursorCharLeft)
  mapInsert(['<A-n>', '<A-ö>'], 'charRight', cursorCharRight)
  mapInsert(['<A-h>'], 'wordLeft', cursorGroupLeft)
  mapInsert(['<A-l>'], 'wordRight', cursorGroupRight)

  // Ctrl-z undoes in insert mode (nvim: <C-o>u).
  mapInsert(['<C-z>'], 'undo', undo)

  // Option-w / Option-b: select the next / previous word (nvim: <C-o>w<C-o>viw).
  // <Esc> steps the cursor one left; `l` puts it back where <C-o> would be.
  Vim.noremap('<A-w>', '<Esc>lwviw', 'insert')
  Vim.noremap('<A-b>', '<Esc>lbviw', 'insert')
}
