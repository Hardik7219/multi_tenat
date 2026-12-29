import mongoose from "mongoose"

const MONGO_URL = process.env.MONGO_URL || "mongodb://127.0.0.1:27017/multi_tenat"

if (!MONGO_URL) throw new Error("MONGO_URL is not define in .env file");

export async function connectDb() {
    try {
        await mongoose.connect(MONGO_URL);
        console.log("MongoDB connected");
    } catch (error) {
        console.error("MongoDB connection failed:", error.message);
        process.exit(1);
    }
}