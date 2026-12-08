// Inbox greeting: "Good afternoon, Pradeep" in the brand gradient.
import { greeting, useUserName } from "../lib/profile";
import { plural } from "../lib/format";

export function Hello({ needs, total }: { needs: number; total: number }) {
  const { first } = useUserName();
  const line = total === 0 ? "You're all caught up. Nothing needs you right now." : needs > 0 ? `${plural(needs, "thing")} need${needs === 1 ? "s" : ""} you, ${total} in all.` : `${plural(total, "thing")} to look at.`;
  return (
    <div className={`hello ${total === 0 ? "hello-center" : ""}`}>
      <h1 className="hello-title">
        <span className="hello-gradient">
          {greeting()}
          {first ? `, ${first}` : ""}
        </span>
      </h1>
      <p className="hello-sub">{line}</p>
    </div>
  );
}
