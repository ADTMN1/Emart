import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import { resolveImageUrl, getOptimizedImageUrl } from './imageOptimization'

const RENDER_API = 'https://emart-b63s.onrender.com'
const VPS_ASSETS = 'https://marcari23emart.com'

function withEnv(
  values: Record<string, string | undefined>,
  callback: () => void
) {
  const previous = Object.fromEntries(
    Object.keys(values).map((key) => [key, process.env[key]])
  )

  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }

  try {
    callback()
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

describe('resolveImageUrl', () => {
  it('uses the API origin when no separate asset origin is configured', () => {
    withEnv({
      VITE_API_URL: RENDER_API,
      VITE_ASSET_BASE_URL: undefined,
    }, () => {
      assert.equal(
        resolveImageUrl('/uploads/products/example.png'),
        `${RENDER_API}/uploads/products/example.png`
      )
    })
  })

  it('uses the separate asset origin instead of the API origin', () => {
    withEnv({
      VITE_API_URL: 'https://api.marcari23emart.com',
      VITE_ASSET_BASE_URL: VPS_ASSETS,
    }, () => {
      assert.equal(
        resolveImageUrl('/uploads/products/example.png'),
        `${VPS_ASSETS}/uploads/products/example.png`
      )
    })
  })

  it('rewrites legacy localhost URLs to the configured asset origin', () => {
    withEnv({
      VITE_API_URL: 'https://api.marcari23emart.com',
      VITE_ASSET_BASE_URL: VPS_ASSETS,
    }, () => {
      assert.equal(
        resolveImageUrl('http://localhost:5000/uploads/products/photo.jpg'),
        `${VPS_ASSETS}/uploads/products/photo.jpg`
      )
    })
  })

  it('preserves query strings when rewriting localhost URLs', () => {
    withEnv({
      VITE_API_URL: RENDER_API,
      VITE_ASSET_BASE_URL: undefined,
    }, () => {
      assert.equal(
        resolveImageUrl('http://localhost:5000/uploads/photo.jpg?v=123'),
        `${RENDER_API}/uploads/photo.jpg?v=123`
      )
    })
  })

  it('passes through external HTTPS URLs unchanged', () => {
    const url = 'https://cdn.example.com/photo.jpg'
    assert.equal(resolveImageUrl(url), url)
  })

  it('passes through Supabase storage URLs unchanged', () => {
    const url = 'https://example.supabase.co/storage/v1/object/public/products/a.jpg'
    assert.equal(resolveImageUrl(url), url)
  })

  it('returns a placeholder for null and empty input', () => {
    assert.ok(resolveImageUrl(null).startsWith('data:image/svg+xml'))
    assert.ok(resolveImageUrl('').startsWith('data:image/svg+xml'))
  })

  it('uses localhost as the final fallback for local development', () => {
    withEnv({
      VITE_API_URL: undefined,
      VITE_ASSET_BASE_URL: undefined,
    }, () => {
      assert.equal(
        resolveImageUrl('/uploads/products/x.png'),
        'http://localhost:5000/uploads/products/x.png'
      )
    })
  })

  it('strips an /api/v1 suffix from the asset origin', () => {
    withEnv({
      VITE_API_URL: RENDER_API,
      VITE_ASSET_BASE_URL: 'https://assets.example.com/api/v1',
    }, () => {
      assert.equal(
        resolveImageUrl('/uploads/products/x.png'),
        'https://assets.example.com/uploads/products/x.png'
      )
    })
  })
})

describe('getOptimizedImageUrl', () => {
  it('resolves uploaded image URLs without changing their origin', () => {
    withEnv({
      VITE_API_URL: 'https://api.marcari23emart.com',
      VITE_ASSET_BASE_URL: VPS_ASSETS,
    }, () => {
      assert.equal(
        getOptimizedImageUrl('/uploads/products/photo.jpg', 'medium'),
        `${VPS_ASSETS}/uploads/products/photo.jpg`
      )
    })
  })

  it('returns a placeholder for null input', () => {
    assert.ok(getOptimizedImageUrl(null, 'medium').startsWith('data:image/svg+xml'))
  })
})
