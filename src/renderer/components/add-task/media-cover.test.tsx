import { act, fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { MediaCover } from './media-options'
import '@testing-library/jest-dom/vitest'

it('shimmers through fetching and decoding, then settles for a loaded or unavailable cover', async () => {
  const view = render(<MediaCover loading />)
  const slot = view.container.querySelector('[data-slot="media-cover"]')
  expect(slot).toHaveAttribute('data-loading')
  view.rerender(
    <MediaCover loading={false} src="data:image/jpeg;base64,AAAA" />
  )
  const img = view.getByTestId('media-cover') as HTMLImageElement
  let decoded!: () => void
  img.decode = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        decoded = resolve
      })
  )
  fireEvent.load(img)
  expect(slot).toHaveAttribute('data-loading')
  await act(async () => decoded())
  expect(slot).not.toHaveAttribute('data-loading')
  view.rerender(
    <MediaCover loading={false} src="data:image/jpeg;base64,AABB" />
  )
  expect(slot).toHaveAttribute('data-loading')
  fireEvent.error(view.getByTestId('media-cover'))
  expect(slot).not.toHaveAttribute('data-loading')
  expect(view.queryByTestId('media-cover')).toBeNull()
  view.rerender(<MediaCover loading={false} />)
  expect(slot).not.toHaveAttribute('data-loading')
})

it('can hide the entire cover after an absent or failed thumbnail settles', async () => {
  const view = render(<MediaCover loading hideUnavailable />)
  const slot = () => view.container.querySelector('[data-slot="media-cover"]')
  expect(slot()).toHaveAttribute('data-loading')
  view.rerender(<MediaCover loading={false} hideUnavailable />)
  expect(slot()).toBeNull()

  view.rerender(
    <MediaCover
      loading={false}
      hideUnavailable
      src="data:image/jpeg;base64,AAAA"
    />
  )
  expect(slot()).toHaveAttribute('data-loading')
  fireEvent.error(view.getByTestId('media-cover'))
  expect(slot()).toBeNull()

  view.rerender(
    <MediaCover
      loading={false}
      hideUnavailable
      src="data:image/jpeg;base64,AABB"
    />
  )
  const image = view.getByTestId('media-cover') as HTMLImageElement
  image.decode = vi.fn().mockResolvedValue(undefined)
  await act(async () => fireEvent.load(image))
  expect(slot()).not.toHaveAttribute('data-loading')
  expect(image).toBeVisible()
})

it('hides covers that fail decoding when unavailable covers are hidden', async () => {
  const view = render(
    <MediaCover
      loading={false}
      hideUnavailable
      src="data:image/jpeg;base64,AAAA"
    />
  )
  const image = view.getByTestId('media-cover') as HTMLImageElement
  image.decode = vi.fn().mockRejectedValue(new Error('decoding failed'))
  await act(async () => fireEvent.load(image))
  expect(view.container.querySelector('[data-slot="media-cover"]')).toBeNull()
})
