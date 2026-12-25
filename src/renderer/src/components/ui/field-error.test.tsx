// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectGroupNameDialog } from '../sidebar/worktree-list/rows/ProjectGroupNameDialog'
import { useRequiredField } from './field-error'

afterEach(cleanup)

/** The message a screen reader announces for the field, or null when it is valid. */
function announcedError(field: HTMLElement): string | null {
  if (field.getAttribute('aria-invalid') !== 'true') {
    return null
  }
  const described = document.getElementById(field.getAttribute('aria-describedby') ?? '')
  return described?.getAttribute('role') === 'alert' ? described.textContent : 'not announced'
}

describe('a dialog that stays mounted while closed', () => {
  it('shows the empty name after submit and forgets it when reopened', async () => {
    const onSubmit = vi.fn()
    const dialog = (open: boolean) => (
      <ProjectGroupNameDialog
        open={open}
        title="New group"
        description="Name the group"
        initialName=""
        confirmLabel="Create"
        onOpenChange={() => {}}
        onSubmit={onSubmit}
      />
    )
    const view = render(dialog(true))
    expect(announcedError(screen.getByLabelText('Group Name'))).toBeNull()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create' })))
    expect(announcedError(screen.getByLabelText('Group Name'))).toBe('This field is required.')
    expect(onSubmit).not.toHaveBeenCalled()

    view.rerender(dialog(false))
    view.rerender(dialog(true))
    expect(announcedError(screen.getByLabelText('Group Name'))).toBeNull()
  })
})

describe('a required field that the server can also reject', () => {
  function KeyForm({ onSave, rejection }: { onSave: (key: string) => void; rejection?: string }) {
    const [key, setKey] = useState('')
    const field = useRequiredField(key, rejection)
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (field.validate()) {
            onSave(key)
          }
        }}
      >
        <input
          aria-label="Key"
          {...field.props}
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
        {field.hint}
        <button type="submit">Save</button>
      </form>
    )
  }
  const field = () => screen.getByLabelText('Key')
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }))

  it('refuses blank input, and does not complain again until the next submit', () => {
    const onSave = vi.fn()
    render(<KeyForm onSave={onSave} />)
    fireEvent.change(field(), { target: { value: '   ' } })
    save()
    expect(announcedError(field())).toBe('This field is required.')

    fireEvent.change(field(), { target: { value: 'sk-1' } })
    expect(announcedError(field())).toBeNull()
    fireEvent.change(field(), { target: { value: '' } })
    expect(announcedError(field())).toBeNull()
    expect(onSave).not.toHaveBeenCalled()

    fireEvent.change(field(), { target: { value: 'sk-1' } })
    save()
    expect(onSave.mock.calls).toEqual([['sk-1']])
  })

  it('announces what the server said about a filled field', () => {
    render(<KeyForm onSave={() => {}} rejection="This key was revoked." />)
    fireEvent.change(field(), { target: { value: 'sk-1' } })
    expect(announcedError(field())).toBe('This key was revoked.')
  })
})
