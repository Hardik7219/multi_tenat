import { User } from "../models/user.model.js";
import bcrypt from "bcrypt";
import { generateAccessToken } from "../utils/jwtTokenGenerator.js";

export const createUser = async (req, res) => {
    try {

        const { email, username, password, tenantId } = req.body;
        if (!email || !username || !password) return res.status(400).json({ message: "fill all the fields" })
        const isExist = await User.findOne({ email });
        if (isExist) {
            return res.status(409).json({ message: "user already exist" });
        }
        const hashPass = await bcrypt.hash(password, 12)
        const user = await User.create({
            username,
            email,
            password: hashPass,
            role: "customer",
            tenantId: tenantId || null
        })
        return res.status(201).json({
            success: true,
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                avatar: user.avatar
            }
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ message: "failed to create user" })
    }
}


export const loginUser = async (req, res) => {
    try {
        const { email, password } = req.body
        if (!email || !password) return res.status(400).json({ message: "fill all the fields" })

        const user = await User.findOne({ email })

        if (!user || !user.password) {
            return res.status(401).json({
                message: "Invalid email or password",
            });
        }
        const passwordMatch = await bcrypt.compare(password, user.password)

        if (!passwordMatch) {
            return res.status(401).json({
                message: "Invalid email or password",
            });
        }
        const accessToken = generateAccessToken(user);

        return res.status(200).json({
            id: user._id.toString(),
            username: user.username,
            email: user.email,
            role: user.role,
            tenantId: user.tenantId?.toString() || null,
            accessToken,
        });

    } catch (error) {
        console.error("LOGIN ERROR:", error);

        return res.status(500).json({
            message: "Internal server error",
        });
    }
}

export async function fetchProfile(req, res) {
    try {
        const user = await User.findById(req.user.id)
            .select("username email avatar role tenantId createdAt updatedAt")
            .lean();

        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        return res.status(200).json({
            user: {
                id: user._id.toString(),
                username: user.username,
                email: user.email,
                avatar: user.avatar || "",
                role: user.role || "customer",
                tenantId: user.tenantId?.toString() || null,
                createdAt: user.createdAt,
                updatedAt: user.updatedAt,
            },
        });
    } catch (error) {
        console.error("FETCH PROFILE ERROR:", error);
        return res.status(500).json({ message: "Failed to fetch profile" });
    }
}

export async function updateProfile(req, res) {
    try {
        const { username } = req.body;

        if (typeof username !== "string" || !username.trim()) {
            return res.status(400).json({ message: "Username is required" });
        }

        const cleanUsername = username.trim();
        if (cleanUsername.length > 60) {
            return res.status(400).json({ message: "Username must be 60 characters or less" });
        }

        const user = await User.findByIdAndUpdate(
            req.user.id,
            { $set: { username: cleanUsername } },
            { new: true, runValidators: true }
        )
            .select("username email avatar role tenantId createdAt updatedAt")
            .lean();

        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        return res.status(200).json({
            message: "Profile updated successfully",
            user: {
                id: user._id.toString(),
                username: user.username,
                email: user.email,
                avatar: user.avatar || "",
                role: user.role || "customer",
                tenantId: user.tenantId?.toString() || null,
                createdAt: user.createdAt,
                updatedAt: user.updatedAt,
            },
        });
    } catch (error) {
        console.error("UPDATE PROFILE ERROR:", error);
        return res.status(500).json({ message: "Failed to update profile" });
    }
}

export async function deleteUser(req, res) {
    try {
        const deleted = await User.findByIdAndDelete(req.user.id);
        if (!deleted) {
            return res.status(404).json({ message: "User not found" });
        }

        return res.status(200).json({ message: "Account deleted successfully" });
    } catch (error) {
        console.error("DELETE USER ERROR:", error);
        return res.status(500).json({ message: "Failed to delete account" });
    }
}