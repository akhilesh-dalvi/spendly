"use client";

import { useClerk } from "@clerk/nextjs";
import { BadgeCheck, ChevronsUpDown, LogOut, Settings } from "lucide-react";
import Link from "next/link";
import { useCallback } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	useSidebar,
} from "@/components/ui/sidebar";

function UserLabel({ email, name }: { email: string; name: string }) {
	return (
		<div className="grid flex-1 text-left text-sm leading-tight">
			<span className="truncate font-medium">{name}</span>
			{/* Without a name, the email already stands in for it. */}
			{email === name ? null : (
				<span className="truncate text-xs">{email}</span>
			)}
		</div>
	);
}

export function NavUser({
	user,
}: {
	user: {
		name: string;
		email: string;
		avatar: string;
	};
}) {
	const { isMobile } = useSidebar();
	const { signOut, openUserProfile } = useClerk();
	const handleProfile = useCallback(() => openUserProfile(), [openUserProfile]);
	const handleSignOut = useCallback(() => signOut(), [signOut]);

	return (
		<SidebarMenu>
			<SidebarMenuItem>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<SidebarMenuButton
							className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
							size="lg"
						>
							<Avatar className="h-8 w-8 rounded-full">
								<AvatarImage alt={user.name} src={user.avatar} />
								<AvatarFallback className="rounded-full">
									{user.name.slice(0, 2).toUpperCase()}
								</AvatarFallback>
							</Avatar>
							<UserLabel email={user.email} name={user.name} />
							<ChevronsUpDown className="ml-auto size-4" />
						</SidebarMenuButton>
					</DropdownMenuTrigger>
					<DropdownMenuContent
						align="end"
						className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
						side={isMobile ? "bottom" : "right"}
						sideOffset={4}
					>
						<DropdownMenuLabel className="p-0 font-normal">
							<div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
								<Avatar className="h-8 w-8 rounded-full">
									<AvatarImage
										alt={user.name}
										className="rounded-full"
										src={user.avatar}
									/>
									<AvatarFallback className="rounded-full">
										{user.name.slice(0, 2).toUpperCase()}
									</AvatarFallback>
								</Avatar>
								<UserLabel email={user.email} name={user.name} />
							</div>
						</DropdownMenuLabel>
						<DropdownMenuSeparator />
						<DropdownMenuGroup>
							<DropdownMenuItem onClick={handleProfile}>
								<BadgeCheck />
								Account
							</DropdownMenuItem>
							<DropdownMenuItem asChild>
								<Link href="/settings">
									<Settings />
									Settings
								</Link>
							</DropdownMenuItem>
						</DropdownMenuGroup>
						<DropdownMenuSeparator />
						<DropdownMenuItem onClick={handleSignOut}>
							<LogOut />
							Log out
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</SidebarMenuItem>
		</SidebarMenu>
	);
}
