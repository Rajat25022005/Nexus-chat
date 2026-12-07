import axios from "axios"
import apiClient from "./client"
import { validateAvatarFile } from "../lib/fileSecurity"

export function extractApiError(err: unknown, fallback = "Something went wrong. Please try again."): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { error?: string; message?: string; detail?: string } | undefined
    const serverMessage = data?.error || data?.message || data?.detail
    if (typeof serverMessage === "string" && serverMessage.trim()) {
      return serverMessage.trim()
    }
    if (err.response?.status && err.response.status >= 500) {
      return fallback
    }
    return err.message || fallback
  }
  if (err instanceof Error && err.message) {
    return err.message
  }
  return fallback
}

export async function updateProfile(
  username?: string,
  email?: string,
  full_name?: string,
  bio?: string,
  is_private?: boolean
) {
  const payload: Record<string, unknown> = {}
  if (username !== undefined && username.trim() !== "") payload.username = username.trim()
  if (email !== undefined && email.trim() !== "") payload.email = email.trim()
  if (full_name !== undefined && full_name.trim() !== "") payload.full_name = full_name.trim()
  if (bio !== undefined) payload.bio = bio
  if (is_private !== undefined) payload.is_private = is_private

  const res = await apiClient.put("/api/auth/profile", payload)
  return res.data
}

export async function getProfile() {
  const res = await apiClient.get("/api/auth/me")
  return res.data
}

export async function uploadAvatar(file: File) {
  const validation = validateAvatarFile(file)
  if (!validation.valid) {
    throw new Error(validation.error || "Invalid avatar image.")
  }

  const formData = new FormData()
  formData.append("file", file, validation.sanitizedName || file.name)

  const res = await apiClient.post("/api/auth/profile/avatar", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  })
  return res.data
}

export async function deleteAccount() {
  const res = await apiClient.delete("/api/auth/profile")
  return res.data
}

export async function sendVerificationOtp(email?: string) {
  const res = await apiClient.post("/api/auth/otp/send", email ? { email } : {})
  return res.data as { success: boolean; message: string; delivery?: "email" | "log" }
}

export async function verifyEmailOtp(email: string, code: string) {
  const res = await apiClient.post("/api/auth/otp/verify", { email, code })
  return res.data as { success: boolean; email_verified: boolean; message: string }
}

export async function requestPasswordReset(email: string) {
  const res = await apiClient.post("/api/auth/password/request-reset", { email })
  return res.data as { success: boolean; message: string; delivery?: "email" | "log" }
}

export async function resetPasswordWithOtp(email: string, code: string, newPassword: string) {
  const res = await apiClient.post("/api/auth/password/reset", {
    email,
    code,
    new_password: newPassword,
  })
  return res.data as { success: boolean; message: string }
}
