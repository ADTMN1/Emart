import * as React from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import {
  ChevronRight,
  Home as HomeIcon,
  ShieldCheck,
  Truck,
  Package,
  Info,
  Star,
  Store,
  User,
  ExternalLink,
  Minus,
  Plus,
  ChevronLeft,
  ChevronRight as ChevronRightIcon,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ZoomIn,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Card, CardContent } from '@/components/ui/Card'
import { ProductCard } from '@/components/ui/ProductCard'
import { OptimizedImage } from '@/components/ui/OptimizedImage'
import { useToast } from '@/components/ui/Toast'
import { cn, formatCurrency } from '@/lib/utils'
import { cachedApi, api, invalidateCache } from '@/lib/api'
import { getOptimizedImageUrlCustom, resolveImageUrl } from '@/lib/imageOptimization'
import { useCart } from '@/contexts/CartContext'
import { useFavorites } from '@/contexts/FavoritesContext'
import { useAuth } from '@/contexts/AuthContext'
import { isSellerRole, SELLER_CANNOT_PURCHASE } from '@/types/role'

interface ProductImage {
  id: string
  productId: string
  path: string
  url: string
  isPrimary: boolean
  sortOrder: number
  createdAt: string
}

interface Product {
  id: string
  name: string
  description: string
  price: number
  estimatedPriceUsd: number
  serviceFee: number
  domesticShipping: number
  internationalShippingUsd: number
  condition: string
  source: string
  seller: string
  sellerType: string
  sellerProfile?: {
    id: string
    storeName: string
    logoUrl: string | null
  } | null
  rating?: number
  reviewCount?: number
  isNew: boolean
  isBestSeller: boolean
  isAvailable: boolean
  tags: string[]
  categoryId: string
  category?: {
    id: string
    name: string
  }
  productImages: ProductImage[]
}

const PLACEHOLDER_IMG = 'data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22800%22%20height%3D%22800%22%20viewBox%3D%220%200%20800%20800%22%3E%3Crect%20fill%3D%22%23f3f4f6%22%20width%3D%22800%22%20height%3D%22800%22%2F%3E%3Ctext%20fill%3D%22%239ca3af%22%20font-family%3D%22sans-serif%22%20font-size%3D%2232%22%20x%3D%2250%25%22%20y%3D%2250%25%22%20text-anchor%3D%22middle%22%20dominant-baseline%3D%22middle%22%3ENo%20Image%3C%2Ftext%3E%3C%2Fsvg%3E'

const normalizeCondition = (condition: string): string => {
  const map: Record<string, string> = {
    NEW: 'New',
    LIKE_NEW: 'Like New',
    VERY_GOOD: 'Very Good',
    GOOD: 'Good',
    ACCEPTABLE: 'Acceptable',
  }
  return map[condition] || condition
}

const normalizeSellerType = (sellerType: string): string => {
  const map: Record<string, string> = {
    SHOP: 'Shop',
    INDIVIDUAL: 'Individual',
  }
  return map[sellerType] || sellerType
}

const getProductImage = (product: any): string => {
  if (product?.productImages && Array.isArray(product.productImages)) {
    const validImages = product.productImages.filter((img: any) => img && img.url)
    if (validImages.length > 0) {
      return validImages[0].url
    }
  }
  if (product?.image) {
    return product.image
  }
  if (product?.images && Array.isArray(product.images) && product.images.length > 0) {
    return product.images[0]
  }
  return 'data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22800%22%20height%3D%22800%22%20viewBox%3D%220%200%20800%20800%22%3E%3Crect%20fill%3D%22%23f3f4f6%22%20width%3D%22800%22%20height%3D%22800%22%2F%3E%3Ctext%20fill%3D%22%239ca3af%22%20font-family%3D%22sans-serif%22%20font-size%3D%2232%22%20x%3D%2250%25%22%20y%3D%2250%25%22%20text-anchor%3D%22middle%22%20dominant-baseline%3D%22middle%22%3ENo%20Image%3C%2Ftext%3E%3C%2Fsvg%3E'
}

const ProductDetails: React.FC = () => {
  const { id } = useParams()
  const navigate = useNavigate()
  const { toast } = useToast()
  const { incrementCartCount } = useCart()
  const { toggleFavorite, isFavorite } = useFavorites()
  // ROLE SEPARATION — a seller may browse this page but never buy from it.
  const { user } = useAuth()
  const isSeller = isSellerRole(user?.role)
  const [imgIdx, setImgIdx] = React.useState(0)
  const [qty, setQty] = React.useState(1)
  // Desktop-only image magnifier (hover-capable, fine-pointer devices).
  const [canZoom] = React.useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(hover: hover) and (pointer: fine)').matches
  )
  const [zoom, setZoom] = React.useState({ x: 50, y: 50, active: false })
  // The zoom lens is mounted only while the user is hovering, so the
  // full-resolution source is fetched on interaction, not on page mount.
  // zoomLoaded drives a short fade-in so the lens doesn't flash blank.
  const [zoomLoaded, setZoomLoaded] = React.useState(false)

  const handleZoomMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canZoom) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    const x = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100))
    const y = Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100))
    setZoom({ x, y, active: true })
  }
  const handleZoomLeave = () => setZoom((z) => ({ ...z, active: false }))
  const [product, setProduct] = React.useState<Product | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [reloadKey, setReloadKey] = React.useState(0)
  const [relatedProducts, setRelatedProducts] = React.useState<Product[]>([])
  const [relatedLoading, setRelatedLoading] = React.useState(false)
  const [isAddingToCart, setIsAddingToCart] = React.useState(false)
  const [isBuyingNow, setIsBuyingNow] = React.useState(false)

  // High-res source for the magnifier (square-cropped like the display image).
  // Computed before any early returns so hook order stays stable.
  const zoomImageSrc: string = React.useMemo(() => {
    if (!product) return ''
    const imgs = (product.productImages || [])
      .filter((img) => img && img.url)
      .map((img) => img.url as string)
    const display = imgs.length > 0 ? imgs : [PLACEHOLDER_IMG]
    const src = display[imgIdx]
    if (!src) return ''
    return getOptimizedImageUrlCustom(src, {
      width: 1200,
      height: 1200,
      quality: 90,
      resize: 'cover',
    })
  }, [product, imgIdx])

  // Reset the zoom fade whenever the high-res source changes (image switch).
  React.useEffect(() => {
    setZoomLoaded(false)
  }, [zoomImageSrc])

  // Fetch product from API with caching
  React.useEffect(() => {
    if (!id) return

    const fetchProduct = async () => {
      try {
        setLoading(true)
        setError(null)
        // Use cached API for faster loads
        const data = await cachedApi.getProduct(id)
        setProduct(data)
      } catch (err: any) {
        console.error('Failed to fetch product:', err)
        setError(err.message || 'Failed to load product')
      } finally {
        setLoading(false)
      }
    }

    fetchProduct()
  }, [id, reloadKey])

  // Auto-refresh when tab becomes visible again (catches stale data after admin edits)
  React.useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setReloadKey((k) => k + 1)
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [])

  const addToCart = async (buyNow = false) => {
    if (!product || (buyNow ? isBuyingNow : isAddingToCart)) return

    // ROLE SEPARATION — a seller account is browsing, not buying. The buttons
    // are hidden for SELLER too, but a stale render or a keyboard-triggered
    // click must not slip a purchase through either.
    if (isSellerRole(user?.role)) {
      toast({
        variant: 'error',
        title: 'Purchasing unavailable',
        description: SELLER_CANNOT_PURCHASE,
      })
      return
    }

    if (buyNow) setIsBuyingNow(true)
    else setIsAddingToCart(true)

    if (buyNow) {
      // Store product for Buy Now checkout (doesn't touch cart)
      const buyNowItem = {
        productId: product.id,
        quantity: qty,
        name: product.name,
        price: product.price,
        estimatedPriceUsd: product.estimatedPriceUsd,
        condition: product.condition,
        image: getProductImage(product),
      }
      sessionStorage.setItem('buyNowItem', JSON.stringify(buyNowItem))
      navigate('/checkout?buyNow=true', { replace: true })
      setIsBuyingNow(false)
      return
    }

    incrementCartCount(qty)

    try {
      invalidateCache.cart()
      await api.post('/cart/items', {
        productId: product.id,
        quantity: qty,
      })
      invalidateCache.cart()

      toast({
        variant: 'success',
        title: 'Added to cart',
        description: `${qty} × ${product.name.slice(0, 40)} added to your cart.`,
      })
    } catch (err: any) {
      incrementCartCount(-qty)
      const status = err?.status || err?.response?.status
      if (status === 401) {
        toast({
          variant: 'warning',
          title: 'Sign in required',
          description: 'Please sign in to add items to your cart.',
        })
        navigate('/login')
        return
      }
      // ROLE SEPARATION — the backend refuses cart writes for SELLER, so map
      // the 403 to the reason instead of a generic failure.
      if (status === 403) {
        toast({
          variant: 'error',
          title: 'Purchasing unavailable',
          description: SELLER_CANNOT_PURCHASE,
        })
        return
      }

      toast({
        variant: 'error',
        title: 'Unable to add to cart',
        description: err?.message || 'Please try again.',
      })
    } finally {
      if (buyNow) setIsBuyingNow(false)
      else setIsAddingToCart(false)
    }
  }

  React.useEffect(() => {
    if (!product?.categoryId || !product?.id) return
    const fetchRelated = async () => {
      try {
        setRelatedLoading(true)
        const data = await api.get<{ products: Product[] }>(
          `/products?category=${encodeURIComponent(product.categoryId)}&limit=8`
        )
        const related = (data?.products || []).filter(p => p.id !== product.id)
        setRelatedProducts(related)
      } catch {
        setRelatedProducts([])
      } finally {
        setRelatedLoading(false)
      }
    }
    fetchRelated()
  }, [product?.categoryId, product?.id])

  // Loading state
  if (loading) {
    return (
      <div className="bg-background min-h-screen flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="h-8 w-8 animate-spin mx-auto text-primary" />
          <p className="mt-4 text-sm text-muted-foreground">Loading product...</p>
        </div>
      </div>
    )
  }

  // Error state
  if (error || !product) {
    return (
      <div className="bg-background min-h-screen flex items-center justify-center">
        <div className="text-center max-w-md mx-auto px-4">
          <AlertCircle className="h-12 w-12 mx-auto text-destructive" />
          <h2 className="mt-4 text-xl font-bold">Product Not Found</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {error || 'The product you are looking for does not exist or has been removed.'}
          </p>
          <Button className="mt-6" onClick={() => navigate('/marketplace')}>
            Back to Marketplace
          </Button>
        </div>
      </div>
    )
  }

  const category = product.category

  const subtotalUsd = product.price
  const totalUsd = subtotalUsd + product.serviceFee + (product.domesticShipping * 0.007) + product.internationalShippingUsd

  // Use productImages from API if available, filter out null URLs, fall back to placeholder
  const validImageUrls = (product.productImages || [])
    .filter(img => img && img.url)
    .map(img => img.url as string)

  const displayImages = validImageUrls.length > 0
    ? validImageUrls
    : [PLACEHOLDER_IMG]

  return (
    <div className="bg-background">
      <div className="container-page py-4 border-b border-border">
        <div className="flex items-center gap-2 text-xs text-muted-foreground overflow-x-auto scrollbar-thin">
          <Link to="/" className="hover:text-primary flex items-center gap-1 shrink-0">
            <HomeIcon className="h-3 w-3" />
            Home
          </Link>
          <ChevronRight className="h-3 w-3 shrink-0" />
          {category && (
            <>
              <Link to={`/categories?id=${category.id}`} className="hover:text-primary shrink-0">
                {category.name}
              </Link>
              <ChevronRight className="h-3 w-3 shrink-0" />
            </>
          )}
          <span className="truncate max-w-xs text-foreground font-medium">
            {product.name}
          </span>
        </div>
      </div>

      <div className="container-page py-6 lg:py-10">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 sm:gap-6 lg:gap-8">
          {/* Images */}
          <div className="space-y-3">
            <div
              className={cn(
                'relative rounded-2xl overflow-hidden bg-muted border border-border max-h-[45vh] lg:max-h-none',
                canZoom && 'lg:cursor-zoom-in'
              )}
              onMouseMove={handleZoomMove}
              onMouseLeave={handleZoomLeave}
            >
              <OptimizedImage
                src={displayImages[imgIdx]}
                alt={`${product.name} - Image ${imgIdx + 1}`}
                size="large"
                context="detail"
                priority={imgIdx === 0}
                showShimmer
                aspectRatio="aspect-square"
                className="w-full h-full object-cover"
              />
              {/* Cursor-following magnifier (desktop only): object-cover keeps
                  the crop identical to the base image; scaling from a
                  transform-origin at the cursor maps the zoom to the pointer.
                  Mounted only while hovering so the 1200x1200 source is never
                  downloaded just because ProductDetails was opened. */}
              {canZoom && zoom.active && zoomImageSrc && (
                <div
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute inset-0 z-10 hidden select-none lg:block',
                    'transition-opacity duration-200 ease-out',
                    zoomLoaded ? 'opacity-100' : 'opacity-0'
                  )}
                >
                  <img
                    src={zoomImageSrc}
                    alt=""
                    draggable={false}
                    loading="eager"
                    decoding="async"
                    onLoad={() => setZoomLoaded(true)}
                    className="h-full w-full object-cover"
                    style={{
                      transform: 'scale(2.5)',
                      transformOrigin: `${zoom.x}% ${zoom.y}%`,
                    }}
                  />
                </div>
              )}
              {canZoom && !zoom.active && (
                <div className="pointer-events-none absolute bottom-3 right-3 z-20 hidden items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1 text-[10px] font-semibold text-foreground shadow-md backdrop-blur lg:flex">
                  <ZoomIn className="h-3 w-3" />
                  Hover to zoom
                </div>
              )}
              {displayImages.length > 1 && (
                <>
                  <button
                    onClick={() => setImgIdx((i) => (i - 1 + displayImages.length) % displayImages.length)}
                    className="absolute left-3 top-1/2 z-20 -translate-y-1/2 h-9 w-9 rounded-full bg-white/90 backdrop-blur shadow-md hover:bg-white flex items-center justify-center text-foreground transition-colors"
                    aria-label="Previous image"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => setImgIdx((i) => (i + 1) % displayImages.length)}
                    className="absolute right-3 top-1/2 z-20 -translate-y-1/2 h-9 w-9 rounded-full bg-white/90 backdrop-blur shadow-md hover:bg-white flex items-center justify-center text-foreground transition-colors"
                    aria-label="Next image"
                  >
                    <ChevronRightIcon className="h-4 w-4" />
                  </button>
                </>
              )}
              <div className="absolute top-3 left-3 flex flex-col gap-1.5">
                {product.isBestSeller && <Badge variant="accent" size="md" dot>BESTSELLER</Badge>}
                <Badge variant="success" size="md">{normalizeCondition(product.condition)}</Badge>
              </div>
            </div>

            {displayImages.length > 1 && (
              <div className="flex gap-2.5 overflow-x-auto scrollbar-thin pb-1">
                {displayImages.map((img, i) => (
                  <button
                    key={i}
                    onClick={() => setImgIdx(i)}
                    className={cn(
                      'shrink-0 aspect-square w-16 h-16 lg:w-20 lg:h-20 rounded-xl overflow-hidden border-2 transition-all',
                      i === imgIdx
                        ? 'border-primary ring-2 ring-primary/20'
                        : 'border-transparent hover:border-border',
                    )}
                  >
                    <OptimizedImage
                      src={img}
                      alt={`${product.name} thumbnail ${i + 1}`}
                      size="thumb"
                      context="thumbnail"
                      lazy
                      showShimmer
                      aspectRatio="aspect-square"
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Product Info */}
          <div className="space-y-6">
            <div>
              <div className="flex items-center gap-2 mb-2 flex-wrap">
                <Badge variant="outline" size="sm">
                  <span className="h-1.5 w-1.5 rounded-full mr-1.5 bg-primary" />
                  {product.source}
                  <ExternalLink className="h-3 w-3 ml-1 opacity-60" />
                </Badge>
                {product.rating && (
                  <Badge variant="outline" size="sm">
                    <Star className="h-3 w-3 text-amber-400 fill-amber-400 mr-1" />
                    {product.rating} ({product.reviewCount?.toLocaleString()})
                  </Badge>
                )}
              </div>

              <h1 className="font-display text-xl lg:text-3xl font-extrabold tracking-tight leading-tight text-balance">
                {product.name}
              </h1>
            </div>

            {/* Seller Info */}
            <div className="flex items-center gap-3 p-3.5 rounded-xl bg-muted/50 border border-border/60">
              <div className="h-11 w-11 rounded-xl bg-primary-50 text-primary flex items-center justify-center overflow-hidden shrink-0">
                {product.sellerProfile?.logoUrl ? (
                  <img
                    src={resolveImageUrl(product.sellerProfile.logoUrl)}
                    alt={`${product.sellerProfile.storeName || 'Shop'} logo`}
                    className="h-full w-full object-contain"
                  />
                ) : normalizeSellerType(product.sellerType) === 'Shop' ? (
                  <Store className="h-5 w-5" />
                ) : (
                  <User className="h-5 w-5" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  {product.sellerProfile ? (
                    <Link to={`/shop/${product.sellerProfile.id}`} className="font-bold text-sm truncate hover:underline">
                      {product.sellerProfile.storeName || product.seller}
                    </Link>
                  ) : (
                    <span className="font-bold text-sm truncate">{product.seller}</span>
                  )}
                  <span className="text-[10px] uppercase tracking-wide font-bold text-muted-foreground px-1.5 py-0.5 rounded bg-muted">
                    {normalizeSellerType(product.sellerType)}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                  <div className="flex items-center gap-0.5">
                    <Star className="h-3 w-3 text-amber-400 fill-amber-400" />
                    <span className="font-medium text-foreground/80">4.9</span>
                  </div>
                  <span>•</span>
                  <span>2.3K sales</span>
                  <span>•</span>
                  <CheckCircle2 className="h-3 w-3 text-success" />
                  <span>Verified</span>
                </div>
              </div>
            </div>

            {/* Price Card */}
            <Card className="border-2 border-primary/20 bg-gradient-to-br from-primary-50/30 to-transparent">
              <CardContent className="p-6">
                <div className="flex items-baseline justify-between gap-4 mb-5">
                  <div>
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="font-display text-3xl lg:text-4xl font-extrabold text-foreground">
                        {formatCurrency(totalUsd, 'USD')}
                      </span>
                      <span className="text-sm font-semibold text-muted-foreground">
                        estimated total
                      </span>
                    </div>
                    <div className="mt-1 text-sm text-muted-foreground flex items-center gap-1.5">
                      <span>Original: {formatCurrency(product.price, 'USD')}</span>
                      <ExternalLink className="h-3 w-3 opacity-60" />
                    </div>
                  </div>
                  <Badge variant="primary" size="md">
                    <Truck className="h-3 w-3 mr-1" />
                    Ships Worldwide
                  </Badge>
                </div>

                <div className="space-y-2.5">
                  {[
                    {
                      label: 'Product Price',
                      value: formatCurrency(product.price, 'USD'),
                      valueUsd: `≈ ${formatCurrency(product.price, 'USD')}`,
                      icon: Package,
                    },
                    {
                      label: 'Domestic Shipping',
                      value: product.domesticShipping === 0 ? 'FREE' : formatCurrency(product.domesticShipping * 0.007, 'USD'),
                      valueUsd: product.domesticShipping === 0 ? 'Included' : `≈ ${formatCurrency(product.domesticShipping * 0.007, 'USD')}`,
                      icon: Truck,
                      free: product.domesticShipping === 0,
                    },
                    {
                      label: 'Marcari23 Service Fee (7%)',
                      value: formatCurrency(product.serviceFee, 'USD'),
                      valueUsd: formatCurrency(product.serviceFee, 'USD'),
                      icon: ShieldCheck,
                      info: 'Includes buyer protection',
                    },
                  ].map((row) => (
                    <div key={row.label} className="flex items-center justify-between text-sm">
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <row.icon className="h-3.5 w-3.5" />
                        <span className="font-medium text-foreground/80">{row.label}</span>
                        {row.info && <Info className="h-3.5 w-3.5 text-info" />}
                      </div>
                      <div className="text-right">
                        <div className={cn('font-semibold', row.free && 'text-success')}>{row.value}</div>
                        <div className="text-[11px] text-muted-foreground">{row.valueUsd}</div>
                      </div>
                    </div>
                  ))}

                  <div className="h-px bg-border/70 my-2" />

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-bold text-foreground">
                      <Truck className="h-4 w-4 text-primary" />
                      Estimated International Shipping
                    </div>
                    <div className="font-bold text-foreground">
                      from {formatCurrency(product.internationalShippingUsd, 'USD')}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground ml-6 leading-snug">
                    Based on DHL Express (3-5 days) to your country. Choose your preferred carrier at checkout.
                  </p>

                  <div className="mt-4 p-4 rounded-xl bg-primary/5 border border-primary/15 flex items-start gap-3">
                    <AlertCircle className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                    <div className="text-xs text-foreground leading-relaxed">
                      <span className="font-bold">Final price confirmed at checkout.</span> International shipping varies by destination and weight. Customs duties may apply in your country.
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Quantity & Actions */}
            <div className="space-y-4">
              <div className="flex items-center gap-2 sm:gap-4">
                <span className="text-sm font-semibold text-foreground w-16 sm:w-20 shrink-0">Quantity</span>
                <div className="inline-flex items-center border border-border rounded-lg overflow-hidden">
                  <button
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                    className="h-10 w-10 flex items-center justify-center hover:bg-muted transition-colors disabled:opacity-40"
                    disabled={qty <= 1}
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="h-10 min-w-12 text-center font-bold flex items-center justify-center">
                    {qty}
                  </span>
                  <button
                    onClick={() => setQty((q) => Math.min(10, q + 1))}
                    className="h-10 w-10 flex items-center justify-center hover:bg-muted transition-colors disabled:opacity-40"
                    disabled={qty >= 10}
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="flex flex-col lg:flex-row gap-3">
                {/* ROLE SEPARATION — the purchasing controls are removed for a
                    seller-only account, with the reason stated in place of a
                    silently disappearing button. The rest of the page (photos,
                    description, seller, related items) stays browsable. */}
                {isSeller ? (
                  <div className="flex-1 min-w-0 flex items-center gap-3 rounded-xl border border-dashed border-border bg-muted/40 px-4 py-4">
                    <Store className="h-5 w-5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground">{SELLER_CANNOT_PURCHASE}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        You are browsing as a seller. Selling happens in the Seller Center.
                      </p>
                    </div>
                  </div>
                ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1 min-w-0">
                <Button
                  size="xl"
                  variant="primary"
                  className="w-full whitespace-nowrap shadow-lg shadow-primary/25 disabled:shadow-none"
                  onClick={() => addToCart(false)}
                  disabled={isAddingToCart}
                  isLoading={isAddingToCart}
                  leftIcon={<Package className="h-4 w-4" />}
                >
                  {isAddingToCart ? 'Adding...' : 'Add to Cart'}
                </Button>
                <Button
                  size="xl"
                  variant="secondary"
                  className="w-full whitespace-nowrap shadow-lg shadow-secondary/25 disabled:shadow-none"
                  onClick={() => addToCart(true)}
                  disabled={isBuyingNow}
                  isLoading={isBuyingNow}
                >
                  {isBuyingNow ? 'Processing...' : 'Buy Now'}
                </Button>
                </div>
                )}
              </div>
            </div>

            {/* Tags */}
            {product.tags.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-2">
                {product.tags.map((t) => (
                  <Link
                    key={t}
                    to={`/marketplace?q=${encodeURIComponent(t)}`}
                    className="px-3 py-1.5 rounded-lg bg-muted hover:bg-primary-50 hover:text-primary text-xs font-medium text-foreground/80 border border-border hover:border-primary-200 transition-colors"
                  >
                    #{t}
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Description */}
        <section className="mt-16 grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-8">
          <div className="space-y-6">
            <h2 className="font-display text-xl lg:text-2xl font-bold mb-4">About this item</h2>
            <div className="p-6 rounded-2xl bg-card border border-border">
              <p className="text-sm text-foreground/85 leading-relaxed" dangerouslySetInnerHTML={{ __html: product.description || '' }} />
              <ul className="mt-5 space-y-2.5">
                {[
                  ['Condition', normalizeCondition(product.condition)],
                  ['Seller Location', 'Global'],
                  ['Shipping from', 'Marcari23 Warehouse'],
                  ['Seller Type', normalizeSellerType(product.sellerType)],
                  ['Marketplace', product.source],
                  ['Item Code', `EM-${product.id.toUpperCase()}-${Math.round(product.price)}`],
                ].map(([k, v]) => (
                  <li key={k} className="flex text-sm border-b border-border/60 pb-2.5 last:border-0 last:pb-0">
                    <span className="w-36 shrink-0 text-muted-foreground font-medium">{k}</span>
                    <span className="text-foreground font-medium">{v}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="space-y-4">
            <Card>
              <CardContent className="p-5 space-y-4">
                <h3 className="font-bold">Shopping Safely with Marcari23</h3>
                <ul className="space-y-3">
                  {[
                    ['Free 45-Day Storage', 'Store items and consolidate'],
                    ['Item Verification', 'Photos before international ship'],
                    ['Buyer Protection', '100% coverage on every order'],
                    ['Secure Payments', 'PCI-DSS certified processing'],
                  ].map(([t, d]) => (
                    <li key={t} className="flex items-start gap-2.5">
                      <CheckCircle2 className="h-4 w-4 text-success shrink-0 mt-0.5" />
                      <div>
                        <div className="text-sm font-semibold">{t}</div>
                        <div className="text-xs text-muted-foreground">{d}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>
        </section>

        {/* Related */}
        <section className="mt-16">
          <div className="flex items-end justify-between mb-6 flex-wrap gap-3">
            <div>
              <h2 className="font-display text-xl lg:text-2xl font-extrabold tracking-tight">
                Related Products
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Customers also viewed these {category?.name || 'items'}
              </p>
            </div>
            <Link to="/marketplace" className="text-sm font-bold text-primary hover:text-primary-700">
              View all →
            </Link>
          </div>
          {relatedLoading ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 lg:gap-6">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="rounded-xl border border-border bg-card overflow-hidden">
                  <div className="aspect-square bg-muted animate-pulse" />
                  <div className="p-4 space-y-3">
                    <div className="h-4 bg-muted rounded animate-pulse w-3/4" />
                    <div className="h-4 bg-muted rounded animate-pulse w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          ) : relatedProducts.length > 0 ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 lg:gap-6">
              {relatedProducts.slice(0, 4).map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  onFavorite={toggleFavorite}
                  isFavorite={isFavorite(p.id)}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border bg-muted/30 p-12 text-center">
              <Package className="h-12 w-12 text-muted-foreground/30 mx-auto mb-4" />
              <h3 className="font-semibold text-muted-foreground">No related products yet</h3>
              <p className="text-sm text-muted-foreground/70 mt-1">Check back soon for similar items</p>
              <Button variant="outline" size="md" className="mt-4" asChild>
                <Link to="/marketplace">Browse all products</Link>
              </Button>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

export default ProductDetails
