import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
export function services() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId || projectId !== process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID) throw new ApiError(503, "Firebase server configuration is missing or mismatched.");
  const app = getApps()[0] ?? initializeApp({ projectId, credential: applicationDefault() });
  return { auth: getAuth(app), db: getFirestore(app) };
}
export async function staff(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) throw new ApiError(401, "Sign in to continue.");
  const { auth, db } = services();
  const claims = await auth.verifyIdToken(token, true).catch(() => { throw new ApiError(401, "Session expired or invalid."); });
  if (claims.jaanifyStaff !== true || claims.email_verified !== true) throw new ApiError(403, "Verified administrator access required.");
  if (process.env.ADMIN_REQUIRE_MFA !== "false" && !claims.firebase.sign_in_second_factor) throw new ApiError(403, "Administrator MFA is required. Contact your security administrator.");
  return { auth, db, uid: claims.uid, roles: claims.jaanifyStaffRole === "support" ? ["support"] : claims.jaanifyStaffRole === "billing" ? ["billing"] : claims.jaanifyStaffRole === "kyc" ? ["kyc"] : claims.jaanifyStaffRole === "owner" ? ["support", "billing", "kyc", "users", "audit"] : [] };
}
export function requireRole(roles: string[], role: string) { if (!roles.includes(role)) throw new ApiError(403, "Your role does not allow this operation."); }
export function requireWrites() { if (process.env.ADMIN_WRITES_ENABLED !== "true") throw new ApiError(503, "Write operations are disabled pending staging validation."); }
