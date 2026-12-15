import type { DesktopProfile, DesktopProfileOpenMode } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  AppWindowIcon,
  ArrowLeftRightIcon,
  CheckIcon,
  HouseIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
} from "lucide-react";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { environmentCatalog } from "~/connection/catalog";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { refreshDesktopProfilesState } from "~/state/desktopProfiles";
import { environmentThreadShells, localKeepAliveEnvironmentIds } from "~/state/threads";

import { CreateProfileDialog } from "../profiles/CreateProfileDialog";
import { ProfileAvatar } from "../profiles/ProfileAvatar";
import { openProfile, useDesktopProfiles } from "../profiles/useDesktopProfiles";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";

const isWorking = (status: string) =>
  status === "preparing" || status === "starting" || status === "running";

/** Threads this app's own backends (primary and local WSL) are running; switching quits them. */
function readWorkingThreadCount(): number {
  return localKeepAliveEnvironmentIds(appAtomRegistry.get(environmentCatalog.catalogValueAtom))
    .flatMap((environmentId) =>
      appAtomRegistry.get(environmentThreadShells.environmentThreadsAtom(environmentId)),
    )
    .filter((thread) => isWorking(thread.status)).length;
}

function WorkingThreadsWarning({ count }: { readonly count: number }) {
  const gt = useGT();
  return gt`${plural(
    { count },
    {
      one: "A thread is still working in this profile.",
      other: part`${{ count }} threads are still working in this profile.`,
    },
  )} Switching closes this window and stops them.`;
}

export function SidebarProfileSwitcher() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { state, current } = useDesktopProfiles();
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmSwitch, setConfirmSwitch] = useState<{
    readonly profile: DesktopProfile;
    readonly working: number;
  } | null>(null);
  const [switchingTo, setSwitchingTo] = useState<DesktopProfile | null>(null);

  if (state === null || current === null) return null;

  // Resolves once the other profile's window shows, which takes a few seconds.
  const runSwitch = async (profile: DesktopProfile) => {
    setSwitchingTo(profile);
    await openProfile(profile, "switch", m);
    setSwitchingTo(null);
  };

  const openIn = (profile: DesktopProfile, target: DesktopProfileOpenMode) => {
    if (profile.isCurrent) return;
    if (target === "window") {
      void openProfile(profile, "window", m);
      return;
    }
    if (switchingTo !== null) return;
    const working = readWorkingThreadCount();
    if (working > 0) {
      setConfirmSwitch({ profile, working });
      return;
    }
    void runSwitch(profile);
  };

  const otherTarget = state.openMode === "window" ? "switch" : "window";
  const triggerLabel = switchingTo
    ? gt`Switching to ${{ name: switchingTo.name }}…`
    : gt`Profile: ${{ name: current.name }}`;

  return (
    <SidebarMenuItem className="shrink-0">
      <Menu
        onOpenChange={(open) => {
          if (open) refreshDesktopProfilesState();
        }}
      >
        <SharedTooltipTrigger
          render={
            <MenuTrigger render={<SidebarMenuButton aria-label={triggerLabel} size="icon" />} />
          }
          label={triggerLabel}
        >
          <ProfileAvatar name={current.name} color={current.color} pending={switchingTo !== null} />
        </SharedTooltipTrigger>
        <MenuPopup side="top" align="start" className="w-72">
          <MenuGroup>
            <MenuGroupLabel>
              <T>Profiles</T>
            </MenuGroupLabel>
            {state.profiles.map((profile) => {
              const otherActionLabel =
                otherTarget === "switch"
                  ? gt`Switch to ${{ name: profile.name }} in this window`
                  : gt`Open ${{ name: profile.name }} in a new window`;
              return (
                <MenuItem key={profile.id} onClick={() => openIn(profile, state.openMode)}>
                  <ProfileAvatar
                    name={profile.name}
                    color={profile.color}
                    size="md"
                    pending={switchingTo?.id === profile.id}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <MenuItemLabel>{profile.name}</MenuItemLabel>
                      {profile.id === state.startupProfileId ? (
                        <HouseIcon
                          aria-label={gt`Opens when the app starts`}
                          className="size-3 shrink-0 text-muted-foreground"
                        />
                      ) : null}
                      {profile.id === state.mobileProfileId ? (
                        <SmartphoneIcon
                          aria-label={gt`Shown in T3 Mobile`}
                          className="size-3 shrink-0 text-muted-foreground"
                        />
                      ) : null}
                    </span>
                    {profile.isCurrent || profile.isRunning ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {profile.isCurrent
                          ? gt`This window`
                          : gt({
                              context: "profile state, already running in another window",
                            })`Open in another window`}
                      </span>
                    ) : null}
                  </span>
                  {profile.isCurrent ? (
                    <CheckIcon className="size-4" />
                  ) : (
                    <SharedTooltipTrigger
                      render={
                        <Button
                          aria-label={otherActionLabel}
                          size="icon-xs"
                          variant="ghost"
                          onClick={(event) => {
                            event.stopPropagation();
                            openIn(profile, otherTarget);
                          }}
                        />
                      }
                      label={otherActionLabel}
                      side="right"
                    >
                      {otherTarget === "switch" ? <ArrowLeftRightIcon /> : <AppWindowIcon />}
                    </SharedTooltipTrigger>
                  )}
                </MenuItem>
              );
            })}
          </MenuGroup>
          <MenuSeparator />
          <MenuItem onClick={() => setCreateOpen(true)}>
            <PlusIcon />
            <T>New profile…</T>
          </MenuItem>
          <MenuItem onClick={() => void navigate({ to: "/settings/profiles" })}>
            <SlidersHorizontalIcon />
            <T>Manage profiles…</T>
          </MenuItem>
          <p className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">
            {state.openMode === "window" ? (
              <T>Click opens a profile in its own window</T>
            ) : (
              <T>Click switches this window to the profile</T>
            )}
          </p>
        </MenuPopup>
      </Menu>
      <CreateProfileDialog
        open={createOpen}
        profiles={state.profiles}
        copyFromId={null}
        onClose={() => setCreateOpen(false)}
      />
      <AlertDialog
        open={confirmSwitch !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmSwitch(null);
        }}
      >
        {confirmSwitch ? (
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {gt`Switch to ${{ name: confirmSwitch.profile.name }}?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                <WorkingThreadsWarning count={confirmSwitch.working} />
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="ghost" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                onClick={() => {
                  const target = confirmSwitch.profile;
                  setConfirmSwitch(null);
                  void runSwitch(target);
                }}
              >
                <T>Switch</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        ) : null}
      </AlertDialog>
    </SidebarMenuItem>
  );
}
