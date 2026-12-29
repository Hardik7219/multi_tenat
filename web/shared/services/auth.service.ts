export interface UserProfile {
    id: string;
    username: string;
    email: string;
    avatar: string;
    role: string;
    tenantId: string | null;
    createdAt?: string;
    updatedAt?: string;
}

const API_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:2000";

function authHeaders(accessToken: string) {
    return {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
    };
}

export async function signupUser(formData: { username?: string; email?: string; password?: string }) {
    const response = await fetch(`${API_URL}/api/auth/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            username: formData.username,
            email: formData.email,
            password: formData.password,
        }),
    });

    if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.message || "Signup failed");
    }
    return response.json();
}

export async function getProfile(accessToken: string): Promise<UserProfile> {
    const response = await fetch(`${API_URL}/api/auth/profile`, {
        method: "GET",
        cache: "no-store",
        headers: authHeaders(accessToken),
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(result.message || "Failed to load profile");
    }
    return result.user;
}

export async function updateUsername(
    username: string,
    accessToken: string
): Promise<UserProfile> {
    const response = await fetch(`${API_URL}/api/auth/profile`, {
        method: "PATCH",
        headers: authHeaders(accessToken),
        body: JSON.stringify({ username }),
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(result.message || "Failed to update username");
    }
    return result.user;
}

export async function deleteProfile(accessToken: string): Promise<void> {
    const response = await fetch(`${API_URL}/api/auth/profile`, {
        method: "DELETE",
        headers: authHeaders(accessToken),
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(result.message || "Failed to delete account");
    }
}
