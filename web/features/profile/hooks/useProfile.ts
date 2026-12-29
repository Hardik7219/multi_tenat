"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import {
    getProfile,
    updateUsername as apiUpdateUsername,
    deleteProfile as apiDeleteProfile,
    type UserProfile,
} from "@/shared/services/auth.service";

export function useProfile() {
    const { data: session, status: sessionStatus } = useSession();
    const accessToken = session?.user?.accessToken as string | undefined;

    const [profile, setProfile] = useState<UserProfile | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");

    const loadProfile = useCallback(async () => {
        if (sessionStatus === "loading") return;

        if (!accessToken) {
            setProfile(null);
            setLoading(false);
            return;
        }

        try {
            setLoading(true);
            setError("");
            const user = await getProfile(accessToken);
            setProfile(user);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to load profile");
        } finally {
            setLoading(false);
        }
    }, [accessToken, sessionStatus]);

    useEffect(() => {
        loadProfile();
    }, [loadProfile]);

    const saveUsername = async (username: string) => {
        if (!accessToken) {
            return { success: false, error: "Not authenticated" };
        }

        const clean = username.trim();
        if (!clean) {
            return { success: false, error: "Username cannot be empty" };
        }

        try {
            setSaving(true);
            const updated = await apiUpdateUsername(clean, accessToken);
            setProfile(updated);
            return { success: true, user: updated };
        } catch (err) {
            const message =
                err instanceof Error ? err.message : "Failed to update username";
            return { success: false, error: message };
        } finally {
            setSaving(false);
        }
    };

    const removeAccount = async () => {
        if (!accessToken) {
            return { success: false, error: "Not authenticated" };
        }

        try {
            setSaving(true);
            await apiDeleteProfile(accessToken);
            setProfile(null);
            return { success: true };
        } catch (err) {
            const message =
                err instanceof Error ? err.message : "Failed to delete account";
            return { success: false, error: message };
        } finally {
            setSaving(false);
        }
    };

    return {
        profile,
        loading: loading || sessionStatus === "loading",
        saving,
        error,
        saveUsername,
        removeAccount,
        reload: loadProfile,
    };
}
