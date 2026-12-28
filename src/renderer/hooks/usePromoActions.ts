/**
 * "Remove" and "Start over" for one promo that has not been released yet.
 *
 * WHY a shared hook: the To Do page and the calendar's day view both offer
 * Remove. The question asked, and what the operator is told afterwards, must
 * not differ between them.
 */
import { useConfirm, useToast } from "../components";

/** Identifies the promo in questions and messages. */
export interface PromoRef {
  releaseQueueId: number;
  filename: string;
  profileName: string;
}

export interface PromoActions {
  /** Asks, then removes. Resolves true when the promo was removed. */
  removePromo: (promo: PromoRef, reason?: string) => Promise<boolean>;
  /** Asks, then runs the promo again. Resolves true when the new run started. */
  restartPromo: (promo: PromoRef) => Promise<boolean>;
}

export const usePromoActions = (): PromoActions => {
  const { confirm } = useConfirm();
  const { toast } = useToast();

  const failed = (title: string, message: string): false => {
    toast({ type: "error", title, message, duration: 10000 });
    return false;
  };

  /**
   * @param reason - Why removal is being suggested, when the operator did not
   *   press Remove themselves (for example, Reject could not go ahead).
   */
  const removePromo = async (promo: PromoRef, reason?: string): Promise<boolean> => {
    const ok = await confirm({
      type: "danger",
      title: "Remove promo",
      message: `${reason ? `${reason} ` : ""}Remove ${promo.filename} (${promo.profileName})?`,
      detail:
        "It will not be released, and its copies in the holding folder are deleted. " +
        "The source file and anything already released are not touched.",
      confirmLabel: "Remove",
    });
    if (!ok) return false;

    try {
      const r = await window.bridgeApi.removePromo(promo.releaseQueueId);
      if (!r.success) return failed("Promo not removed", r.error || "Unknown error");
      const left = r.data?.filesLeft?.length ?? 0;
      toast(
        left > 0
          ? {
              type: "warning",
              title: "Promo removed",
              message: `${left} held ${left === 1 ? "file" : "files"} could not be deleted. To Do will list ${left === 1 ? "it" : "them"} as stranded.`,
              duration: 10000,
            }
          : { type: "success", title: "Promo removed", message: promo.filename }
      );
      return true;
    } catch (err) {
      return failed("Promo not removed", String(err));
    }
  };

  const restartPromo = async (promo: PromoRef): Promise<boolean> => {
    const ok = await confirm({
      type: "warning",
      title: "Start over",
      message: `Run ${promo.filename} (${promo.profileName}) again from its source file?`,
      detail:
        "It uses the show's current settings, including auto-approve if that is on. " +
        "The promo you have now stays in the list until the new one replaces it.",
      confirmLabel: "Start over",
    });
    if (!ok) return false;

    try {
      const r = await window.bridgeApi.restartPromo(promo.releaseQueueId);
      if (!r.success || !r.data) return failed("Promo could not be started over", r.error || "Unknown error");
      toast({
        type: "success",
        title: r.data.from === "server" ? "Downloading the promo again" : "Running the promo again",
        message: `${r.data.filename}. The new copy replaces this one when it is ready.`,
      });
      return true;
    } catch (err) {
      return failed("Promo could not be started over", String(err));
    }
  };

  return { removePromo, restartPromo };
};
