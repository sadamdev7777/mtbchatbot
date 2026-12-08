import { ContactsApp } from "@/components/contacts/contacts-app";
import { PhoneContacts } from "@/components/contacts/phone-contacts";

export const metadata = { title: "Contacts" };

export default function Page() {
  // A phone gets a short list to find someone and reach them; filters, import and bulk actions are for a computer.
  return (
    <>
      <div className="md:hidden"><PhoneContacts /></div>
      <div className="hidden md:block"><ContactsApp /></div>
    </>
  );
}
