import { redirect } from "next/navigation";

/**
 * „За редакция“ moved into „За одобрение“ (28 Oct 2026). Old links and
 * bookmarks land on the new tab.
 */
export default function CatalogReconcilePage() {
  redirect("/catalog/queue?tab=za-redakcia");
}
