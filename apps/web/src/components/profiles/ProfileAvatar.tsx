import { cn } from "~/lib/utils";
import { profileInitial } from "~/state/desktopProfiles";

import { Spinner } from "../ui/spinner";

const SIZE_CLASSES = {
  sm: "size-5 text-[10px]",
  md: "size-6 text-[11px]",
  lg: "size-9 text-sm",
} as const;

export function ProfileAvatar({
  name,
  color,
  size = "sm",
  pending = false,
}: {
  readonly name: string;
  readonly color: string;
  readonly size?: keyof typeof SIZE_CLASSES;
  readonly pending?: boolean;
}) {
  if (pending) {
    return (
      <span className={cn("inline-flex shrink-0 items-center justify-center", SIZE_CLASSES[size])}>
        <Spinner size={size === "lg" ? "lg" : "md"} tone="muted" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white",
        SIZE_CLASSES[size],
      )}
      style={{ backgroundColor: color }}
    >
      {profileInitial(name)}
    </span>
  );
}
