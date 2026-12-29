import jwt from "jsonwebtoken";
import { getJwtSecret } from "./jwtSecret.js";

export function generateAccessToken(user) {
    if (!user?._id) {
        throw new Error("User ID is missing");
    }
    return jwt.sign(
        {
            id: user._id.toString(),
            tenantId: user.tenantId ? user.tenantId.toString() : null,
            role: user.role,
        },
        getJwtSecret(),
        {
            expiresIn: "1d",
        }
    );
}