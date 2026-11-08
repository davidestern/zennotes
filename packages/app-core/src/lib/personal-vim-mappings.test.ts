// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { history } from '@codemirror/commands'
import { getCM, vim, Vim } from '@replit/codemirror-vim'
import { registerDisplayLineMotion } from './cm-vim-display-line'

const views: EditorView[] = []
afterEach(() => views.splice(0).forEach((v) => v.destroy()))

function mount(doc: string, anchor: number): EditorView {
  registerDisplayLineMotion(() => 'logical')
  const view = new EditorView({
    state: EditorState.create({ doc, selection: { anchor }, extensions: [vim(), history()] }),
    parent: document.body
  })
  views.push(view)
  view.focus()
  return view
}

function keys(view: EditorView, ...seq: string[]): void {
  const cm = getCM(view)!
  for (const key of seq) Vim.handleKey(cm, key, 'user')
}

const head = (view: EditorView): number => view.state.selection.main.head
const selected = (view: EditorView): string => {
  const { from, to } = view.state.selection.main
  return view.state.sliceDoc(from, to)
}

describe('personal vim mappings', () => {
  it('H goes to the first non-blank, L to the last non-blank', () => {
    const view = mount('  hello world  \nnext', 8)
    keys(view, 'H')
    expect(head(view)).toBe(2)
    keys(view, 'L')
    expect(head(view)).toBe(12)
  })

  it('dL deletes to the end of the line, inclusive', () => {
    const view = mount('hello world', 6)
    keys(view, 'd', 'L')
    expect(view.state.doc.toString()).toBe('hello ')
  })

  it('vL selects through the last character', () => {
    const view = mount('hello world', 0)
    keys(view, 'v', 'L')
    expect(selected(view)).toBe('hello world')
  })

  it('visual < keeps the selection', () => {
    const view = mount('    a\n    b', 0)
    keys(view, 'V', 'j', '<')
    expect(view.state.doc.toString()).toBe('  a\n  b')
    expect(getCM(view)!.state.vim!.visualMode).toBe(true)
  })

  it('Ctrl-a selects everything', () => {
    const view = mount('one\ntwo', 5)
    keys(view, '<C-a>')
    expect(selected(view)).toBe('one\ntwo')
  })

  it('insert-mode Ctrl-h / Ctrl-l go to line start / end', () => {
    const view = mount('hello world', 0)
    keys(view, 'w', 'i', '<C-l>')
    expect(head(view)).toBe(11)
    keys(view, '<C-h>')
    expect(head(view)).toBe(0)
    expect(getCM(view)!.state.vim!.insertMode).toBe(true)
  })

  it('insert-mode Option moves by char, word and line', () => {
    const view = mount('one two\nthree', 4)
    keys(view, 'i', '<A-n>')
    expect(head(view)).toBe(5)
    keys(view, '<A-g>')
    expect(head(view)).toBe(4)
    keys(view, '<A-h>')
    expect(head(view)).toBe(0)
    keys(view, '<A-l>')
    expect(head(view)).toBe(3)
    // <A-j>/<A-k> and Ctrl-Shift-j/k need real layout, which jsdom lacks: untested here.
  })

  it('insert-mode Ctrl-z undoes', () => {
    const view = mount('abc', 3)
    keys(view, 'A')
    view.dispatch({ changes: { from: 3, insert: 'X' }, userEvent: 'input.type' })
    keys(view, '<C-z>')
    expect(view.state.doc.toString()).toBe('abc')
  })

  it('Option-w selects the next word, Option-b the previous', () => {
    const view = mount('one two three', 5)
    keys(view, 'i', '<A-w>')
    expect(selected(view)).toBe('three')
    const back = mount('one two three', 5)
    keys(back, 'i', '<A-b>')
    expect(selected(back)).toBe('two')
  })
})
