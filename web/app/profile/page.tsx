"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Building2, Mail, Pencil, Settings, Ticket as TicketIcon, Check, X } from "lucide-react";

import { useProfile } from "@/features/profile/hooks/useProfile";
import { useTenants } from "@/features/tenants/hooks/useTenants";
import { useTickets } from "@/features/tickets/hooks/useTickets";
import { DashboardMetrics } from "@/features/dashboard/components/DashboardMetrics";
import TenantList from "@/features/tenants/components/TenantList";
import { TicketList } from "@/features/tickets/components/TicketList";
import { Card } from "@/shared/ui/Card";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";

export default function ProfilePage() {
    const {
        profile,
        loading: profileLoading,
        saving,
        error: profileError,
        saveUsername,
    } = useProfile();

    const {
        myTenants,
        loading: tenantsLoading,
        error: tenantsError,
        loadMyTenants,
    } = useTenants();

    const {
        tickets,
        stats,
        loading: ticketsLoading,
        error: ticketsError,
    } = useTickets();

    const [editingUsername, setEditingUsername] = useState(false);
    const [usernameDraft, setUsernameDraft] = useState("");
    const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

    useEffect(() => {
        if (profile?.username) {
            setUsernameDraft(profile.username);
        }
    }, [profile?.username]);

    useEffect(() => {
        loadMyTenants();
    }, [loadMyTenants]);

    const handleSaveUsername = async (e: React.FormEvent) => {
        e.preventDefault();
        setFeedback(null);

        const result = await saveUsername(usernameDraft);
        if (result.success) {
            setEditingUsername(false);
            setFeedback({ type: "success", text: "Username updated successfully." });
        } else {
            setFeedback({ type: "error", text: result.error || "Failed to update username." });
        }
    };

    const handleCancelEdit = () => {
        setUsernameDraft(profile?.username || "");
        setEditingUsername(false);
        setFeedback(null);
    };

    if (profileLoading) {
        return (
            <main className="flex min-h-[60vh] items-center justify-center p-6 text-white">
                <div className="flex flex-col items-center gap-4">
                    <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />
                    <p className="text-sm text-white/50">Loading profile...</p>
                </div>
            </main>
        );
    }

    if (profileError || !profile) {
        return (
            <main className="flex min-h-[60vh] items-center justify-center p-6 text-white">
                <Card className="max-w-md text-center">
                    <h2 className="text-lg font-semibold">Unable to load profile</h2>
                    <p className="mt-2 text-sm text-red-400">
                        {profileError || "Profile unavailable."}
                    </p>
                </Card>
            </main>
        );
    }

    const initial = profile.username?.trim().charAt(0).toUpperCase() || "U";

    return (
        <main className="min-h-screen bg-[#050505] text-white p-6 md:p-10">
            <div className="mx-auto max-w-7xl space-y-10">
                {/* Profile Header */}
                <Card className="relative overflow-hidden p-6 sm:p-8">
                    <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-5 min-w-0">
                            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-tr from-purple-500 to-blue-500 text-2xl font-bold text-white border border-white/20">
                                {initial}
                            </div>

                            <div className="min-w-0">
                                {!editingUsername ? (
                                    <div className="flex flex-wrap items-center gap-3">
                                        <h1 className="text-2xl font-bold tracking-tight truncate sm:text-3xl">
                                            {profile.username}
                                        </h1>
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            onClick={() => {
                                                setUsernameDraft(profile.username);
                                                setFeedback(null);
                                                setEditingUsername(true);
                                            }}
                                            className="px-3 py-1.5 text-xs"
                                        >
                                            <Pencil size={14} className="mr-1.5" />
                                            Update Username
                                        </Button>
                                    </div>
                                ) : (
                                    <form
                                        onSubmit={handleSaveUsername}
                                        className="flex flex-col gap-2 sm:flex-row sm:items-center"
                                    >
                                        <Input
                                            value={usernameDraft}
                                            onChange={(e) => setUsernameDraft(e.target.value)}
                                            placeholder="Enter new username"
                                            disabled={saving}
                                            className="w-full sm:w-64"
                                        />
                                        <div className="flex items-center gap-2">
                                            <Button
                                                type="submit"
                                                isLoading={saving}
                                                className="px-3 py-2 text-xs"
                                            >
                                                <Check size={14} className="mr-1" />
                                                Save
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                onClick={handleCancelEdit}
                                                disabled={saving}
                                                className="px-3 py-2 text-xs"
                                            >
                                                <X size={14} className="mr-1" />
                                                Cancel
                                            </Button>
                                        </div>
                                    </form>
                                )}

                                <p className="mt-2 flex items-center gap-2 text-sm text-white/50">
                                    <Mail size={14} />
                                    <span className="truncate">{profile.email}</span>
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-center">
                                <p className="text-xs text-white/40">Tenants</p>
                                <p className="text-lg font-semibold text-white">{myTenants.length}</p>
                            </div>
                            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-center">
                                <p className="text-xs text-white/40">Tickets</p>
                                <p className="text-lg font-semibold text-white">{tickets.length}</p>
                            </div>
                        </div>
                    </div>

                    {feedback && (
                        <div
                            role="status"
                            className={`mt-5 rounded-xl border px-4 py-2.5 text-sm ${
                                feedback.type === "success"
                                    ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-400"
                                    : "border-red-500/20 bg-red-500/10 text-red-400"
                            }`}
                        >
                            {feedback.text}
                        </div>
                    )}
                </Card>

                {/* Ticket Overview */}
                <section className="space-y-4">
                    <h2 className="text-xl font-semibold tracking-tight">Overview</h2>
                    <DashboardMetrics stats={stats} />
                </section>

                {/* My Tenants */}
                <section className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                            <Building2 size={20} className="text-blue-400" />
                            <h2 className="text-xl font-semibold tracking-tight">
                                Your Organizations
                            </h2>
                        </div>
                        <Link href="/tenants">
                            <Button variant="secondary" className="text-xs">
                                Manage Tenants
                            </Button>
                        </Link>
                    </div>

                    {tenantsError && (
                        <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                            {tenantsError}
                        </div>
                    )}

                    {tenantsLoading && myTenants.length === 0 ? (
                        <p className="text-sm text-white/40">Loading organizations...</p>
                    ) : myTenants.length === 0 ? (
                        <Card className="py-10 text-center">
                            <p className="text-sm text-white/60">
                                You haven&apos;t created any organizations yet.
                            </p>
                            <Link href="/tenants" className="mt-4 inline-block">
                                <Button>Create Organization</Button>
                            </Link>
                        </Card>
                    ) : (
                        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                            {myTenants.map((tenant) => (
                                <div key={tenant._id} className="space-y-2">
                                    <TenantList tenant={tenant} />
                                    <Link
                                        href={`/settings?tenantId=${tenant._id}`}
                                        className="block"
                                    >
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            className="w-full text-xs"
                                        >
                                            <Settings size={14} className="mr-1.5" />
                                            Update Settings
                                        </Button>
                                    </Link>
                                </div>
                            ))}
                        </div>
                    )}
                </section>

                {/* My Tickets */}
                <section className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                            <TicketIcon size={20} className="text-purple-400" />
                            <h2 className="text-xl font-semibold tracking-tight">
                                Your Tickets
                            </h2>
                        </div>
                        <Link href="/tickets">
                            <Button variant="secondary" className="text-xs">
                                View All Tickets
                            </Button>
                        </Link>
                    </div>

                    {ticketsError && (
                        <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                            {ticketsError}
                        </div>
                    )}

                    {ticketsLoading ? (
                        <p className="text-sm text-white/40">Loading tickets...</p>
                    ) : (
                        <TicketList tickets={tickets} />
                    )}
                </section>
            </div>
        </main>
    );
}
