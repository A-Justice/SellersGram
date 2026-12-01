"use client";

import { useEffect, useState } from "react";
import { subscribeListingEngagement } from "@/lib/engagement-store";

type Props = {
  sellerId?: string;
  listingId?: string;
  viewCount?: number;
  callInterestCount?: number;
  className?: string;
  /** When true, always show view count (including 0) for sellers. */
  showEmpty?: boolean;
};

export function ListingEngagementStats({
  sellerId,
  listingId,
  viewCount: initialViewCount = 0,
  callInterestCount: initialCallInterestCount = 0,
  className = "",
  showEmpty = false,
}: Props) {
  const [viewCount, setViewCount] = useState(initialViewCount);
  const [callInterestCount, setCallInterestCount] = useState(
    initialCallInterestCount,
  );

  useEffect(() => {
    setViewCount(initialViewCount);
    setCallInterestCount(initialCallInterestCount);
  }, [initialViewCount, initialCallInterestCount]);

  useEffect(() => {
    if (!sellerId || !listingId) return;
    return subscribeListingEngagement(
      sellerId,
      listingId,
      (stats) => {
        setViewCount(stats.viewCount);
        setCallInterestCount(stats.callInterestCount);
      },
      {
        viewCount: initialViewCount,
        callInterestCount: initialCallInterestCount,
      },
    );
  }, [sellerId, listingId, initialViewCount, initialCallInterestCount]);

  if (!showEmpty && !viewCount && !callInterestCount) return null;

  const viewsLabel = `${viewCount.toLocaleString()} view${viewCount === 1 ? "" : "s"}`;

  return (
    <p className={`text-sm text-muted ${className}`}>
      {showEmpty || viewCount > 0 ? viewsLabel : null}
      {(showEmpty || viewCount > 0) && callInterestCount > 0 ? " · " : null}
      {callInterestCount > 0
        ? `${callInterestCount.toLocaleString()} call interest${
            callInterestCount === 1 ? "" : "s"
          }`
        : null}
    </p>
  );
}
