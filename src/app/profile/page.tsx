import type { Metadata } from "next";
import { Profile } from "@/components/profile/Profile";

export const metadata: Metadata = { title: "Your taste" };

export default function ProfilePage() {
  return <Profile />;
}
