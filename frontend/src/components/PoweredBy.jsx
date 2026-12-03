import { brand } from "../lib/branding";
export default function PoweredBy() {
  return (
    <a
      className="powered-by"
      href={brand.contactUrl}
      target="_blank"
      rel="noopener noreferrer"
    >
      Powered by {brand.companyName}
    </a>
  );
}
