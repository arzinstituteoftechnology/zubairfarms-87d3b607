import { Link } from "react-router-dom";
import { Mail, FileBarChart } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SeoHead } from "@/components/SeoHead";

export default function EmailNotifications() {
  return (
    <div className="space-y-4">
      <SeoHead title="Email Notifications | Zubair MeatFlow" description="Email setup and daily report readiness." path="/settings/email-notifications" />
      <div>
        <h1 className="text-2xl font-bold">Email Notifications</h1>
        <p className="text-sm text-muted-foreground">Email setup and business reports for Zubair MeatFlow.</p>
      </div>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Mail className="h-5 w-5" /> Email setup</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-4 sm:grid-cols-2">
            <div><dt className="text-sm text-muted-foreground">Sender name</dt><dd className="font-medium">Zubair MeatFlow</dd></div>
            <div><dt className="text-sm text-muted-foreground">From address</dt><dd className="font-medium break-all">noreply@zubairfarm.com</dd></div>
            <div><dt className="text-sm text-muted-foreground">Email domain</dt><dd className="font-medium break-all">notify.zubairfarm.com</dd></div>
            <div><dt className="text-sm text-muted-foreground">Authentication templates</dt><dd className="font-medium">Configured</dd></div>
          </dl>
          <p className="text-sm text-muted-foreground">Check the current domain verification status and send a test from More → Emails in the project editor. Branded emails can send only after verification completes.</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><FileBarChart className="h-5 w-5" /> Daily business reports</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="font-medium">Automatic daily report emails are not active yet.</p>
          <p className="text-sm text-muted-foreground">Business report emails include a PDF with sales detail, profit summary and finalized closing stock. Automatic daily delivery is awaiting confirmation of the recipient and Pakistan-time schedule.</p>
          <Button variant="outline" asChild><Link to="/reports">Open Reports Center</Link></Button>
        </CardContent>
      </Card>
    </div>
  );
}