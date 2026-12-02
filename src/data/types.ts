export type ListingStatus =
  | "draft"
  | "pending"
  | "live"
  | "rejected"
  | "sold"
  | "hidden";

export type UserRole = "buyer" | "seller" | "admin";

export type Seller = {
  id: string;
  name: string;
  phone: string;
  joinedYear: number;
  rating: number;
  reviewCount: number;
  verified: boolean;
  city: string;
  photoUrl?: string | null;
  bannerUrl?: string | null;
};

export type Listing = {
  id: string;
  title: string;
  description: string;
  priceGhs: number | null;
  negotiable: boolean;
  contactForPrice: boolean;
  categoryId: string;
  subcategoryId: string;
  condition: "new" | "used";
  regionId: string;
  city: string;
  photoUrls: string[];
  videoUrl?: string | null;
  attributes?: Record<string, string>;
  sellerId?: string;
  seller: Seller;
  status: ListingStatus;
  rejectReason?: string;
  boostedUntil: string | null;
  createdAt: string;
  publishedAt: string | null;
  embedding?: number[];
  embeddingSource?: string;
  viewCount?: number;
  callInterestCount?: number;
};

export type UserInterest = {
  listingId: string;
  sellerId: string;
  categoryId: string;
  regionId: string;
  viewedAt?: string;
  callRevealedAt?: string;
  callInterest?: boolean;
  lastSeenAt?: string;
};

/** Signed-in people who opened a listing (seller-only visibility). */
export type ListingViewer = {
  viewerUid: string;
  viewerName: string;
  lastViewedAt: string;
  viewCount: number;
};

export type BoostPackage = {
  id: string;
  days: number;
  priceGhs: number;
  label: string;
};

export type ChatThread = {
  id: string;
  listingId: string;
  listingTitle: string;
  listingPhoto: string;
  buyerId: string;
  sellerId: string;
  buyerName: string;
  sellerName: string;
  lastMessage: string;
  updatedAt: string;
  /** Moderation notice from the system Admin identity (no public profile). */
  isAdminThread?: boolean;
};

/** Product photo or a custom upload pointed at in a chat message. */
export type ChatProductReference = {
  listingId: string;
  listingTitle: string;
  imageUrl: string;
  imageIndex: number;
  /** True when the sender uploaded their own photo (not from an ad gallery). */
  custom?: boolean;
};

export type ChatMessage = {
  id: string;
  threadId: string;
  fromUid?: string;
  from: "buyer" | "seller";
  text: string;
  createdAt: string;
  editedAt?: string;
  clientPending?: boolean;
  reference?: ChatProductReference;
};

export type Report = {
  id: string;
  listingId: string;
  listingTitle: string;
  reason: string;
  status: "open" | "resolved";
  createdAt: string;
};

export type AppNotification = {
  id: string;
  userId: string;
  title: string;
  body: string;
  href: string;
  type: "message" | "listing" | "system";
  threadId?: string;
  read: boolean;
  createdAt: string;
};

export type ProtectOrderStatus =
  | "pending_payment"
  | "held"
  | "released"
  | "refunded"
  | "expired";

/** Optional Protect escrow order (Paystack-held until seller redeems). */
export type ProtectOrder = {
  id: string;
  listingId: string;
  sellerId: string;
  buyerId: string;
  title: string;
  photoUrl: string;
  amountGhs: number;
  feeGhs: number;
  totalGhs: number;
  currency: "GHS";
  status: ProtectOrderStatus;
  paystackReference: string;
  paidAt: string | null;
  expiresAt: string | null;
  releasedAt: string | null;
  transferCode?: string | null;
  transferStatus?: string | null;
  lastError?: string | null;
  createdAt: string;
  /** Present only for the buyer via API while status is held. */
  releaseCode?: string;
};

export type SellerPayout = {
  type: "mobile_money" | "bank";
  accountNumber: string;
  bankCode?: string;
  provider?: string;
  accountName?: string;
  recipientCode: string;
  updatedAt: string;
};

/** Public listing comments — replies nest one level (YouTube-style). */
export type ListingComment = {
  id: string;
  listingId: string;
  sellerId: string;
  /** Null for top-level; replies always point at the root comment id. */
  parentId: string | null;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
};
