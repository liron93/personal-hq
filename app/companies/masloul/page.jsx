import AccessGate from "../AccessGate";
import CompanyShell from "../CompanyShell";
import Company from "@/companies/masloul/Company";

export default function Page() {
  return <AccessGate slug="masloul"><CompanyShell title="מסלול 2027–2031" fullWidth><Company /></CompanyShell></AccessGate>;
}
