import { lazy, Suspense } from "react";
import { Switch, Route, useLocation } from "wouter";
import { motion } from "framer-motion";
import { routeVariants } from "@/motion";
import NotFound from "@/pages/not-found";
import Login from "@/pages/login";
import Dashboard from "@/pages/dashboard";
import Agents from "@/pages/agents";
import Workflows from "@/pages/workflows";
import ReportBuilder from "@/pages/report-builder";
import Marketplace from "@/pages/marketplace";
const Brain = lazy(() => import("@/pages/brain"));
const BrainChat = lazy(() => import("@/pages/brain-chat"));
const Settings = lazy(() => import("@/pages/settings"));
const Talk = lazy(() => import("@/pages/talk"));
const Sigma = lazy(() => import("@/pages/sigma"));

function AppWrapper() {
  const [location] = useLocation();
  return (
    <motion.div
      key={location}
      initial={false}
      animate="animate"
      variants={routeVariants}
    >
      <Suspense fallback={<p role="status">Loading…</p>}>
        <Switch>
          <Route path="/login" component={Login} />
          <Route path="/talk" component={Talk} />
          <Route path="/brain" component={Brain} />
          <Route path="/brain-chat" component={BrainChat} />
          <Route path="/settings" component={Settings} />
          <Route path="/sigma" component={Sigma} />
          <Route path="/coding" component={Dashboard} />
          <Route path="/redteam" component={Dashboard} />
          <Route path="/osint" component={Dashboard} />
          <Route path="/reports" component={ReportBuilder} />
          <Route path="/tutor" component={Dashboard} />
          <Route path="/agents" component={Agents} />
          <Route path="/workflows" component={Workflows} />
          <Route path="/marketplace" component={Marketplace} />
          <Route path="/" component={Dashboard} />
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </motion.div>
  );
}
export default AppWrapper;
