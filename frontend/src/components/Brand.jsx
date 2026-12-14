import { brand, productIcon } from "../lib/branding";
import { SchoolLogo, SchoolContact } from "./SchoolIdentity";
export default function Brand({ school }) {
  return (
    <div className="brand">
      <span className="brand-icon">
        {school?.logoUrl ? (
          <SchoolLogo school={school} />
        ) : (
          <img src={productIcon} alt="" className="product-mark" />
        )}
      </span>
      <div className="brand-copy">
        <span className="brand-name" title={school?.name || brand.productName}>{school?.name || brand.productName}</span>
        <div className="brand-subtitle" title={school ? [school.address, school.city, school.country, school.phone, school.email].filter(Boolean).join(", ") : brand.companyName}>
          {school ? <SchoolContact school={school} /> : brand.companyName}
        </div>
      </div>
    </div>
  );
}
