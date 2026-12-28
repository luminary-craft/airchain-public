/**
 * Promo metadata overlay — single source of truth for how
 * `profile.promo.metadataOverride` layers onto `profile.metadata` for promo files.
 *
 * WHY a shared helper (not inline in each call site):
 * Two code paths inject broadcast metadata into promo WAVs:
 *   1. ProfileEngine's initial injection (auto/fixed tag-mix flow, via buildPromoProfile).
 *   2. todoHandlers' reinject-after-manual-mix flow (strips chunks during FFmpeg
 *      mix, then rewrites them using the profile).
 *
 * Previously only path (1) applied the override. Path (2) read the raw
 * `profile.metadata.*` branch and wrote main-show values into the promo file,
 * so manually-cued promos landed in automation with the wrong title/artist/
 * cutId/category/dates/times. Centralizing the overlay here makes the two
 * paths provably identical.
 *
 * Overlay rules (same as pre-existing buildPromoProfile):
 *   - Only override when the promo-specific field is truthy; empty/undefined
 *     falls back to the main-show value, so users don't have to duplicate
 *     every field.
 *   - map: title, artist, cutId
 *   - cart: categoryId, outcue, startDate, endDate, startTime, endTime
 *   - Other fields (additional, custom, renaming) are not part of the
 *     override and come from the main profile.metadata verbatim.
 */
import type { IShowProfile } from "../../shared/types";

type MetadataConfig = IShowProfile["metadata"];
type PromoMetadataOverride = NonNullable<IShowProfile["promo"]["metadataOverride"]>;

export const applyPromoMetadataOverlay = (
  metadata: MetadataConfig,
  override: PromoMetadataOverride | undefined
): MetadataConfig => {
  if (!override) return metadata;
  return {
    ...metadata,
    map: {
      ...metadata.map,
      ...(override.cutId && { cutId: override.cutId }),
      ...(override.title && { title: override.title }),
      ...(override.artist && { artist: override.artist }),
    },
    cart: {
      ...metadata.cart,
      ...(override.categoryId && { categoryId: override.categoryId }),
      ...(override.outcue && { outcue: override.outcue }),
      ...(override.startDate && { startDate: override.startDate }),
      ...(override.endDate && { endDate: override.endDate }),
      ...(override.startTime && { startTime: override.startTime }),
      ...(override.endTime && { endTime: override.endTime }),
    },
  };
};
