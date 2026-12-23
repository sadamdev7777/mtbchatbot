import { AgentsList } from "@/components/ai/agents-list";
import { PhoneAi } from "@/components/ai/phone-ai";

export const metadata = { title: "AI Team" };

export default function Page() {
  // A phone shows who is working and can pause one; training and rules are for a computer.
  return (
    <>
      <div className="md:hidden"><PhoneAi /></div>
      <div className="hidden md:block"><AgentsList /></div>
    </>
  );
}
