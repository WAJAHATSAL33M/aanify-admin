/* Explicit operator-only setup, never exposed as an API. */
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
const [uid, role, confirmation] = process.argv.slice(2);
const projectId=process.env.FIREBASE_PROJECT_ID;
if (!projectId || !uid || !["owner","support","billing","kyc","revoke"].includes(role) || confirmation!=="--confirm") {
 console.error("Usage: set FIREBASE_PROJECT_ID then node scripts/set-staff-role.mjs UID owner|support|billing|kyc|revoke --confirm");process.exit(1);
}
const auth=getAuth(initializeApp({projectId,credential:applicationDefault()}));
const user=await auth.getUser(uid);
if(role!=="revoke"&&(!user.emailVerified||user.disabled||!user.multiFactor?.enrolledFactors?.length))throw Error("Staff must have a verified email, active account and enrolled MFA.");
const claims={...(user.customClaims??{})};
if(role==="revoke"){delete claims.jaanifyStaff;delete claims.jaanifyStaffRole;}else{claims.jaanifyStaff=true;claims.jaanifyStaffRole=role;}
await auth.setCustomUserClaims(uid,claims);
await auth.revokeRefreshTokens(uid);
console.log("Updated Jaanify staff role for",uid,"in",projectId,". Sign in again.");
