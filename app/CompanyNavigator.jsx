"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, BriefcaseBusiness, Compass, Dumbbell, HeartPulse, Home, LayoutDashboard, ShoppingBasket, WalletCards } from "lucide-react";
import { useAccess } from "@/lib/useAccess";
import { isHqVisible, visibleCompanySlugs } from "@/lib/workspace";
import styles from "./company-navigator.module.css";

const destinations = [
  { href: "/", label: "מרכז שליטה", Icon: LayoutDashboard },
  { href: "/companies/beit-hadash", label: "בית", Icon: Home },
  { href: "/companies/kesef", label: "כספים", Icon: WalletCards },
  { href: "/companies/avoda", label: "קריירה", Icon: BriefcaseBusiness },
  { href: "/companies/health", label: "בריאות", Icon: Dumbbell },
  { href: "/companies/nefesh", label: "רווחה", Icon: HeartPulse },
  // "משק בית" עובר דרך אותו visibleCompanySlugs כמו שאר החברות המשותפות (SHARED_COMPANY_READ_CAPABILITY.household
  // ב-lib/authz/capabilities.js → company.household.read, partner_household). שקד לא מקבלת יכולת זו, ולכן לא רואה יעד זה.
  { href: "/companies/household", label: "משק בית", Icon: ShoppingBasket },
  // מסלול 2027–2031: חברה אישית; מוצגת רק למי ש-visibleCompanySlugs מתיר (owner / מצב אישי).
  { href: "/companies/masloul", label: "מסלול", Icon: Compass },
];

const slugOf = href => href.split("/")[2];

export default function CompanyNavigator() {
  const pathname = usePathname();
  const { ready, access } = useAccess();
  // עד שהיכולות נבדקו לא מציגים יעדים שעלולים להיות מוסתרים. member רואה רק מה שמותר לו, בלי מרכז שליטה אם אין לו hq.view.
  const shown = !ready ? [] : destinations.filter(d => d.href === "/" ? isHqVisible(access) : visibleCompanySlugs(access, [slugOf(d.href)]).length === 1);
  return <nav className={styles.navigator} aria-label="ניווט מהיר בין החברות">
    <Link href="/" className={styles.core} aria-label="Personal HQ — מרכז שליטה"><Building2 size={18} /></Link>
    <div className={styles.destinations}>{shown.map(({ href, label, Icon }) => {
      const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
      return <Link href={href} className={`${styles.destination} ${active ? styles.active : ""}`} key={href} aria-current={active ? "page" : undefined}>
        <Icon size={18} /><span>{label}</span>
      </Link>;
    })}</div>
    <span className={styles.status} aria-label="JARVIS זמין"><i />JARVIS</span>
  </nav>;
}
