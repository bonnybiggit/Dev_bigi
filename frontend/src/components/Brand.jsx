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
      <div>
        {school?.name || brand.productName}
        <div className="brand-subtitle">
          {school ? <SchoolContact school={school} /> : brand.companyName}
        </div>
      </div>
    </div>
  );
}
