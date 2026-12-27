import * as React from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Copy, Store as StoreIcon } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ProductCard } from '@/components/ui/ProductCard';
import { Loading } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { api } from '@/lib/api';
import { resolveImageUrl } from '@/lib/imageOptimization';

interface Shop {
  id: string;
  storeName: string;
  storeDescription: string;
  logoUrl: string | null;
  bannerUrl: string | null;
  status: string;
}

interface ShopProduct {
  id: string;
  name: string;
  price: number;
  estimatedPriceUsd: number;
  condition: string;
  seller: string;
  sellerType: string;
  source: string;
  domesticShipping: number;
  internationalShippingUsd: number;
  serviceFee: number;
  description: string;
  category?: { id: string; name: string };
  tags: string[];
  isNew?: boolean;
  isBestSeller?: boolean;
  rating?: number;
  reviewCount?: number;
  ratingAgg?: number;
  ratingCount?: number;
  productImages?: Array<{
    id: string;
    productId: string;
    path: string;
    url: string;
    isPrimary: boolean;
    sortOrder: number;
    createdAt: string;
  }>;
}

interface ShopResponse {
  shop: Shop;
  products: ShopProduct[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export default function ShopPage() {
  const { sellerId } = useParams<{ sellerId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const page = Math.max(1, Number(searchParams.get('page')) || 1);

  const [data, setData] = React.useState<ShopResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .get<ShopResponse>(`/shops/${sellerId}?page=${page}&limit=24`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err: any) => {
        if (active) setError(err?.message || 'Shop not found.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sellerId, page]);

  const handleCopyLink = async () => {
    const url = `${window.location.origin}/shop/${sellerId}`;
    try {
      await navigator.clipboard.writeText(url);
      toast({ variant: 'success', title: 'Shop link copied', description: url });
    } catch {
      toast({ variant: 'error', title: 'Copy failed', description: url });
    }
  };

  const setPage = (next: number) => setSearchParams(next > 1 ? { page: String(next) } : {});

  if (loading) return <Loading />;

  if (error || !data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <StoreIcon className="mx-auto h-10 w-10 text-muted-foreground" />
        <h1 className="mt-4 font-display text-xl font-bold">Shop unavailable</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error || 'This shop does not exist.'}</p>
        <Link to="/marketplace" className="mt-6 inline-block text-sm font-semibold text-primary hover:underline">
          Back to marketplace
        </Link>
      </div>
    );
  }

  const { shop, products, pagination } = data;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        {shop.bannerUrl ? (
          <div className="h-36 w-full overflow-hidden bg-muted sm:h-48">
            <img src={resolveImageUrl(shop.bannerUrl)} alt={`${shop.storeName} banner`} className="h-full w-full object-cover" />
          </div>
        ) : (
          <div className="h-24 bg-gradient-to-r from-destructive/15 via-primary/10 to-muted sm:h-32" />
        )}
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:p-6">
          <div className="-mt-16 flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-4 border-card bg-background shadow-sm sm:-mt-20 sm:h-28 sm:w-28">
            {shop.logoUrl ? (
              <img src={resolveImageUrl(shop.logoUrl)} alt={`${shop.storeName} logo`} className="h-full w-full object-contain" />
            ) : (
              <StoreIcon className="h-9 w-9 text-destructive" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-2xl font-extrabold tracking-tight">{shop.storeName}</h1>
            {shop.storeDescription && (
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{shop.storeDescription}</p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              {pagination.total} {pagination.total === 1 ? 'product' : 'products'}
            </p>
          </div>
          <Button type="button" variant="outline" size="md" leftIcon={<Copy className="h-4 w-4" />} onClick={handleCopyLink}>
            Copy shop link
          </Button>
        </div>
      </div>

      <div className="mt-8">
        <h2 className="font-display text-lg font-bold">Products from {shop.storeName}</h2>
        {products.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">This shop has no products available yet.</p>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </div>

      {pagination.totalPages > 1 && (
        <div className="mt-8 flex items-center justify-center gap-4">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page <= 1}
            leftIcon={<ChevronLeft className="h-4 w-4" />}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page >= pagination.totalPages}
            rightIcon={<ChevronRight className="h-4 w-4" />}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
