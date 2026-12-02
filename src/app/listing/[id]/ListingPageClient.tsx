"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MessageCircle, Shield } from "lucide-react";
import { DeleteAdButton } from "@/components/DeleteAdButton";
import { ListingAttributes } from "@/components/ListingAttributes";
import { ListingComments } from "@/components/ListingComments";
import { ListingEngagementStats } from "@/components/ListingEngagementStats";
import { ListingViewers } from "@/components/ListingViewers";
import { RemoteImage } from "@/components/RemoteImage";
import { ListingGrid } from "@/components/ListingGrid";
import { ListingVideo } from "@/components/ListingVideo";
import { SellerPhoneReveal } from "@/components/SellerPhoneReveal";
import { ShareListingButton } from "@/components/ShareListingButton";
import { TopBadge } from "@/components/TopBadge";
import { WhatsAppButton } from "@/components/WhatsAppButton";
import { useAuth } from "@/context/AuthContext";
import type { Listing } from "@/data/types";
import { categoryById } from "@/lib/categories";
import { trackListingEngagement } from "@/lib/engagement-store";
import {
  ensureBuyerListingThread,
  inboxDraftStorageKey,
} from "@/lib/chat-store";
import { boostDaysLeft, formatGhs, isBoosted, timeAgo } from "@/lib/format";
import { setListingStatus } from "@/lib/listings-store";
import { regionById } from "@/lib/regions";
import { toWhatsAppLink } from "@/lib/phone";
import { markSellerDigestSeen } from "@/lib/seller-digest";
import { ListingDetailSkeleton } from "@/components/PageSkeleton";
import { ProtectPaySheet } from "@/components/ProtectPaySheet";
import { useSellerListing } from "@/lib/use-seller-listings";

function defaultChatNote(title: string) {
  return `Hi, is "${title}" still available?`;
}

export function ListingPageClient({
  listingId,
  initialListing,
  relatedListings = [],
}: {
  listingId: string;
  initialListing: Listing | null;
  relatedListings?: Listing[];
}) {
  const sellerIdFromSsr =
    initialListing?.sellerId || initialListing?.seller.id || "";
  const { listing, ready } = useSellerListing(
    sellerIdFromSsr || undefined,
    listingId,
    initialListing,
  );
  const [active, setActive] = useState(0);
  const [note, setNote] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [protectOpen, setProtectOpen] = useState(false);
  const noteSeeded = useRef(false);
  const { user } = useAuth();
  const router = useRouter();
  const more = relatedListings;

  const isMine = Boolean(
    user &&
      listing &&
      (listing.sellerId === user.uid || listing.seller.id === user.uid),
  );
  const sellerId = listing?.sellerId || listing?.seller.id || "";

  useEffect(() => {
    if (!listing || isMine) return;
    const key = `vg-view-${listing.id}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    void trackListingEngagement({
      listingId: listing.id,
      sellerId,
      categoryId: listing.categoryId,
      regionId: listing.regionId,
      type: "view",
    });
  }, [listing, isMine, sellerId]);

  useEffect(() => {
    if (!isMine || !user) return;
    void markSellerDigestSeen(user.uid);
  }, [isMine, user]);

  useEffect(() => {
    if (!listing || noteSeeded.current) return;
    noteSeeded.current = true;
    setNote(defaultChatNote(listing.title));
  }, [listing]);

  if (!listing) {
    if (!ready) return <ListingDetailSkeleton />;
    return (
      <div className="py-20 text-center">
        <h1 className="font-display text-3xl">Ad not found</h1>
        <Link href="/" className="mt-4 inline-block text-accent">
          Back home
        </Link>
      </div>
    );
  }

  const top = isBoosted(listing);
  const category = categoryById(listing.categoryId);
  const region = regionById(listing.regionId);

  async function chat() {
    if (!user) {
      router.push(`/login?next=/listing/${listing!.id}`);
      return;
    }
    if (isMine || chatBusy) return;
    setChatBusy(true);
    try {
      const thread = await ensureBuyerListingThread(listing!, user);
      // New / empty thread: prefill composer — do not send until they hit Send.
      if (!thread.lastMessage.trim()) {
        const text =
          note.trim() || defaultChatNote(listing!.title);
        sessionStorage.setItem(inboxDraftStorageKey(thread.id), text);
      }
      router.push(`/inbox?thread=${thread.id}`);
    } catch (error) {
      console.error(error);
      setChatBusy(false);
    }
  }

  return (
    <div className="grid min-w-0 max-w-full gap-8 lg:grid-cols-[1.15fr_0.85fr]">
      <div className="min-w-0">
        <div className="relative mx-auto aspect-[4/3] w-full max-h-[min(52vh,320px)] overflow-hidden rounded-[28px] bg-canvas sm:max-h-none sm:aspect-[5/4]">
          <RemoteImage
            src={listing.photoUrls[active] || ""}
            alt={listing.title}
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 100vw, 60vw"
            priority
            className="object-contain object-center"
          />
        </div>
        {listing.photoUrls.length > 1 && (
          <div className="-mx-1 mt-3 flex gap-2 overflow-x-auto px-1 pb-1">
            {listing.photoUrls.map((photo, index) => (
              <button
                key={photo}
                type="button"
                onClick={() => setActive(index)}
                className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl ${
                  active === index ? "ring-2 ring-ink" : "ring-1 ring-line"
                }`}
              >
                <RemoteImage src={photo} alt="" className="object-cover object-center" />
              </button>
            ))}
          </div>
        )}
        {listing.videoUrl ? (
          <div className="mt-4">
            <ListingVideo url={listing.videoUrl} />
          </div>
        ) : null}
      </div>

      <div className="min-w-0 space-y-6">
        <div>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex flex-wrap items-center gap-2 text-xs uppercase tracking-[0.16em] text-muted">
              {top && <TopBadge />}
              <span>{category?.name}</span>
              <span>·</span>
              <span>{listing.condition}</span>
            </div>
            <ShareListingButton
              title={listing.title}
              priceLabel={
                listing.contactForPrice
                  ? "Contact for price"
                  : formatGhs(listing.priceGhs)
              }
              listingId={listing.id}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-canvas px-3 text-sm font-medium text-ink shadow-[0_0_0_1px_var(--color-line)]"
            />
          </div>
          <h1 className="mt-3 break-words font-display text-3xl leading-tight tracking-tight sm:text-4xl">
            {listing.title}
          </h1>
          <p className="mt-3 text-2xl font-semibold">
            {listing.contactForPrice
              ? "Contact for price"
              : formatGhs(listing.priceGhs)}
            {listing.negotiable && !listing.contactForPrice ? (
              <span className="ml-2 text-sm font-medium text-muted">
                Negotiable
              </span>
            ) : null}
          </p>
          <p className="mt-2 text-sm text-muted">
            {listing.city}
            {region ? `, ${region.name}` : ""} ·{" "}
            {timeAgo(listing.publishedAt || listing.createdAt)}
            {top ? ` · Top for ${boostDaysLeft(listing)} more days` : ""}
          </p>
          {isMine && (
            <ListingEngagementStats
              sellerId={sellerId}
              listingId={listing.id}
              viewCount={listing.viewCount}
              callInterestCount={listing.callInterestCount}
              className="mt-2"
              showEmpty
            />
          )}
          {isMine && (
            <div className="mt-4 flex flex-wrap gap-2">
              {listing.status !== "rejected" && listing.status !== "hidden" ? (
                <Link
                  href={`/sell/${listing.id}`}
                  className="inline-flex h-10 items-center rounded-full bg-paper px-4 text-sm font-semibold text-ink shadow-[0_0_0_1px_var(--color-line)] hover:shadow-[0_0_0_1px_var(--color-ink)]"
                >
                  Edit
                </Link>
              ) : null}
              {listing.status === "live" ? (
                <>
                  <Link
                    href={`/boost/${listing.id}`}
                    className="inline-flex h-10 items-center rounded-full bg-gold/20 px-4 text-sm font-semibold text-ink shadow-[0_0_0_1px_rgba(212,160,23,0.45)] hover:bg-gold/30"
                  >
                    Boost
                  </Link>
                  <button
                    type="button"
                    className="inline-flex h-10 items-center rounded-full bg-ink px-4 text-sm font-semibold text-paper hover:bg-ink/90"
                    onClick={() => {
                      void setListingStatus([listing], listing.id, "sold");
                    }}
                  >
                    Mark sold
                  </button>
                </>
              ) : null}
              {listing.status === "sold" ? (
                <button
                  type="button"
                  className="inline-flex h-10 items-center rounded-full bg-accent px-4 text-sm font-semibold text-paper hover:bg-accent-dark"
                  onClick={() => {
                    void setListingStatus([listing], listing.id, "live");
                  }}
                >
                  Mark available
                </button>
              ) : null}
              <DeleteAdButton
                listing={listing}
                className="inline-flex h-10 items-center rounded-full bg-paper px-4 text-sm font-semibold text-red-700 shadow-[0_0_0_1px_rgba(185,28,28,0.28)] hover:bg-red-50"
                afterDelete={() => router.push("/my-ads")}
              />
            </div>
          )}
        </div>

        {isMine ? (
          <ListingViewers listingId={listing.id} sellerId={sellerId} />
        ) : null}

        <div className="rounded-[24px] bg-paper p-5 shadow-[0_0_0_1px_var(--color-line)]">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium">{listing.seller.name}</p>
              <p className="text-sm text-muted">
                {listing.seller.verified ? "Verified · " : ""}
                {listing.seller.rating} · {listing.seller.reviewCount} reviews
              </p>
            </div>
            <Link
              href={`/seller/${listing.sellerId || listing.seller.id}`}
              className="text-sm font-medium text-accent"
            >
              Profile
            </Link>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {isMine ? (
              <p className="col-span-2 text-sm text-muted">
                This is your ad. Buyers can call, WhatsApp, or chat you from here.
              </p>
            ) : (
              <>
                <SellerPhoneReveal
                  phone={listing.seller.phone}
                  listingId={listing.id}
                  sellerId={sellerId}
                  categoryId={listing.categoryId}
                  regionId={listing.regionId}
                  className="col-span-2"
                />
                {toWhatsAppLink(listing.seller.phone) ? (
                  <WhatsAppButton
                    phone={listing.seller.phone}
                    message={`Hi, I'm interested in "${listing.title}" on Vendors Gram.`}
                  />
                ) : null}
                <button
                  type="button"
                  onClick={() => void chat()}
                  disabled={chatBusy}
                  className={`${
                    toWhatsAppLink(listing.seller.phone) ? "" : "col-span-2 "
                  }inline-flex h-12 items-center justify-center gap-2 rounded-full bg-accent text-sm font-medium text-paper disabled:opacity-60`}
                >
                  <MessageCircle className="size-4" />
                  {chatBusy ? "Opening…" : "Chat"}
                </button>
              </>
            )}
          </div>
          {!isMine && (
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={defaultChatNote(listing.title)}
              className="mt-3 h-20 w-full resize-none rounded-2xl bg-canvas px-3 py-2 text-sm outline-none"
            />
          )}
          {!isMine ? (
            <button
              type="button"
              onClick={() => {
                if (!user) {
                  router.push(`/login?next=/listing/${listing.id}`);
                  return;
                }
                setProtectOpen(true);
              }}
              className="mt-3 text-left text-xs font-medium text-muted underline-offset-2 hover:text-accent hover:underline"
            >
              Safer pay · Protect
            </button>
          ) : null}
        </div>

        {!isMine ? (
          <ProtectPaySheet
            listing={listing}
            open={protectOpen}
            onClose={() => setProtectOpen(false)}
          />
        ) : null}

        <div>
          <h2 className="font-display text-xl">Details</h2>
          <ListingAttributes
            categoryId={listing.categoryId}
            subcategoryId={listing.subcategoryId}
            attributes={listing.attributes}
          />
          <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink/80">
            {listing.description}
          </p>
        </div>

        <div className="flex min-w-0 items-start gap-3 rounded-[22px] bg-gold/15 p-4 text-sm">
          <Shield className="mt-0.5 size-4 shrink-0" />
          <p className="min-w-0 break-words">
            Meet in public. Check the item before you pay. Do not pay in
            advance — even for delivery.{" "}
            <Link href="/safety" className="font-medium underline">
              Safety tips
            </Link>
          </p>
        </div>

        <ListingComments listing={listing} />
      </div>

      {more.length > 0 && (
        <div className="min-w-0 lg:col-span-2">
          <h2 className="mb-4 font-display text-2xl">Similar ads</h2>
          <ListingGrid listings={more} />
        </div>
      )}
    </div>
  );
}
