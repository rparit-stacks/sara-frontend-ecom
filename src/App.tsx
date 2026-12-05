import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from "react-router-dom";
import { ChatWidget } from "@/components/ai-chat";
import { AdminAiChatWidget } from "@/components/admin-ai-chat";
import { SITE_UNDER_MAINTENANCE } from "@/siteMaintenance";
import Maintenance from "@/pages/Maintenance";
import { CurrencyProvider } from "@/context/CurrencyContext";
import { LoadingProvider } from "@/context/LoadingContext";
import { ChatPageContextProvider } from "@/context/ChatPageContext";
import ScrollToTop from "./components/ScrollToTop";
import AuthSessionListener from "./components/AuthSessionListener";
import VisitTracker from "./components/VisitTracker";
import ErrorBoundary from "@/components/common/ErrorBoundary";
import CategoryProducts from "./pages/CategoryProducts";
import ProductDetail from "./pages/ProductDetail";
import Cart from "./pages/Cart";
import Checkout from "./pages/Checkout";
import Wishlist from "./pages/Wishlist";
import Login from "./pages/Login";
import Contact from "./pages/Contact";
import About from "./pages/About";
import FAQ from "./pages/FAQ";
import Terms from "./pages/Terms";
import MarketingTerms from "./pages/MarketingTerms";
import Unsubscribe from "./pages/Unsubscribe";
import Privacy from "./pages/Privacy";
import DataDeletion from "./pages/DataDeletion";
import Shipping from "./pages/Shipping";
import NotFound from "./pages/NotFound";
import Customize from "./pages/Customize";
import CustomDesign from "./pages/CustomDesign";
import MakeYourOwn from "./pages/MakeYourOwn";
import Dashboard from "./pages/Dashboard";
import OrderDetail from "./pages/OrderDetail";
import OrderConfirmation from "./pages/OrderConfirmation";
import TestimonialSubmit from "./pages/TestimonialSubmit";
import PaymentPage from "./pages/PaymentPage";
import AuthCallback from "./pages/AuthCallback";
import AdminInvite from "./pages/admin/AdminInvite";
import AdminForgotPassword from "./pages/admin/AdminForgotPassword";
import AdminResetPassword from "./pages/admin/AdminResetPassword";
import AdminLogin from "./pages/admin/AdminLogin";
import AdminDashboard from "./pages/admin/AdminDashboard";
import AdminProducts from "./pages/admin/AdminProducts";
import AdminProductEdit from "./pages/admin/AdminProductEdit";
import AdminFabrics from "./pages/admin/AdminFabrics";
import AdminDesigns from "./pages/admin/AdminDesigns";
import AdminCMS from "./pages/admin/AdminCMS";
import AdminCategories from "./pages/admin/AdminCategories";
import AdminCategoryForm from "./pages/admin/AdminCategoryForm";
import AdminCustomConfig from "./pages/admin/AdminCustomConfig";
import AdminAiContext from "./pages/admin/AdminAiContext";
import AdminUsers from "./pages/admin/AdminUsers";
import AdminAdmins from "./pages/admin/AdminAdmins";
import CustomProductDetail from "./pages/CustomProductDetail";
import Blog from "./pages/Blog";
import BlogDetail from "./pages/BlogDetail";
import Inquiry from "./pages/Inquiry";
import AdminBlog from "./pages/admin/AdminBlog";
import AdminHomepageBlogs from "./pages/admin/AdminHomepageBlogs";
import AdminFAQ from "./pages/admin/AdminFAQ";
import AdminCoupons from "./pages/admin/AdminCoupons";
import AdminShipping from "./pages/admin/AdminShipping";
import AdminContactSubmissions from "./pages/admin/AdminContactSubmissions";
import AdminOrders from "./pages/admin/AdminOrders";
import AdminOrderDetail from "./pages/admin/AdminOrderDetail";
import AdminBusinessConfig from "./pages/admin/AdminBusinessConfig";
import AdminPaymentConfig from "./pages/admin/AdminPaymentConfig";
import AdminCurrencyMultipliers from "./pages/admin/AdminCurrencyMultipliers";
import WhatsAppOverview from "./pages/admin/whatsapp/WhatsAppOverview";
import WhatsAppPricing from "./pages/admin/whatsapp/WhatsAppPricing";
import WhatsAppSend from "./pages/admin/whatsapp/WhatsAppSend";
import WhatsAppMessages from "./pages/admin/whatsapp/WhatsAppMessages";
import ThemedHome from "./themes/ThemedHome";
import { ThemeRoute } from "./themes/ThemeProvider";
import ThemedProducts from "./themes/ThemedProducts";
import { ThemedCategories, ThemedCategory } from "./themes/ThemedCategories";
import ChatOnWhatsApp from "./pages/ChatOnWhatsApp";
import WhatsAppIncoming from "./pages/admin/whatsapp/WhatsAppIncoming";
import WhatsAppBot from "./pages/admin/whatsapp/WhatsAppBot";
import WhatsAppBroadcasts from "./pages/admin/whatsapp/WhatsAppBroadcasts";
import WhatsAppBroadcastNew from "./pages/admin/whatsapp/WhatsAppBroadcastNew";
import WhatsAppBroadcastDetail from "./pages/admin/whatsapp/WhatsAppBroadcastDetail";
import WhatsAppTemplates from "./pages/admin/whatsapp/WhatsAppTemplates";
import WhatsAppTemplateEditor from "./pages/admin/whatsapp/WhatsAppTemplateEditor";
import AdminPlatformPayments from "./pages/admin/AdminPlatformPayments";
import AdminNotificationCenter from "./pages/admin/AdminNotificationCenter";
import AdminLogs from "./pages/admin/AdminLogs";
import AdminIncidentRca from "./pages/admin/AdminIncidentRca";
import AdminDbSnapshots from "./pages/admin/AdminDbSnapshots";
import AdminRuntimeConfig from "./pages/admin/AdminRuntimeConfig";
import AdminMarketplace from "./pages/admin/AdminMarketplace";
import AdminMarketplaceItem from "./pages/admin/AdminMarketplaceItem";
import AdminRoles from "./pages/admin/AdminRoles";
import ProtectedAdminRoute from "./components/admin/ProtectedAdminRoute";
import ProtectedPortalAdminRoute from "./components/admin/ProtectedPortalAdminRoute";
import ProtectedSuperAdminRoute from "./components/admin/ProtectedSuperAdminRoute";
import { useAdminPermissions } from "@/hooks/useAdminPermissions";
import MaintenancePlan from "./pages/admin/MaintenancePlan";
import PortalGuard from "./components/portal/PortalGuard";
import PortalHome from "./pages/portal/PortalHome";
import ClientWorkspacePreview from "./pages/portal/ClientWorkspacePreview";
import PortalMessages from "./pages/portal/PortalMessages";
import PortalActivity from "./pages/portal/PortalActivity";
import PortalFiles from "./pages/portal/PortalFiles";
import PortalProfile from "./pages/portal/PortalProfile";
import PortalSettings from "./pages/portal/PortalSettings";
import PortalThreads from "./pages/portal/PortalThreads";
import PortalInvoices from "./pages/portal/PortalInvoices";
import PortalPaymentHistory from "./pages/portal/PortalPaymentHistory";
import PortalAdminDashboard from "./pages/portal/admin/AdminDashboard";
import AdminClientWorkspacePreview from "./pages/portal/admin/AdminClientWorkspacePreview";
import PortalAdminInquiries from "./pages/portal/admin/AdminInquiries";
import PortalAdminQuotations from "./pages/portal/admin/AdminQuotations";
import PortalAdminPaymentLinks from "./pages/portal/admin/AdminPaymentLinks";
import PortalAdminPaymentHistory from "./pages/portal/admin/AdminPaymentHistory";
import PortalAdminInvoices from "./pages/portal/admin/AdminInvoices";
import PortalAdminTechPacks from "./pages/portal/admin/AdminTechPacks";
import PortalAdminClients from "./pages/portal/admin/AdminClients";
import PortalAdminSettings from "./pages/portal/admin/AdminSettings";
import PortalAdminInquiryForm from "./pages/portal/admin/AdminInquiryForm";
import PortalAdminInquiryContent from "./pages/portal/admin/AdminInquiryContent";
import PortalAdminForms from "./pages/portal/admin/AdminForms";
import PortalAdminFormBuilder from "./pages/portal/admin/AdminFormBuilder";
import PortalAdminQuoteBuilder from "./pages/portal/admin/AdminQuoteBuilder";
import PortalAdminInquiryDetail from "./pages/portal/admin/AdminInquiryDetail";
import PortalAdminAssignments from "./pages/portal/admin/AdminAssignments";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Serve cached data instantly and treat it as fresh for 60s, so revisiting
      // a page shows immediately instead of a 2s refetch. Data older than this
      // still shows instantly, then refreshes in the background.
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

// Site-wide AI chat is mounted here, OUTSIDE <Routes>, so it survives route changes instead
// of unmounting/remounting (and losing all conversation state) on every page navigation —
// each <Route>'s element wraps itself in its own <Layout>, so anything mounted inside Layout
// gets torn down on every nav. Hidden on admin/portal surfaces the same way FloatingWhatsApp
// used to be — by simply not rendering there, not a per-page opt-in.
const HIDDEN_CHAT_PREFIXES = ['/admin-sara', '/portal-admin', '/portal', '/super-admin'];

const SiteWideChatWidget = () => {
  const location = useLocation();
  const isHidden = HIDDEN_CHAT_PREFIXES.some(
    (prefix) => location.pathname === prefix || location.pathname.startsWith(`${prefix}/`)
  );
  if (isHidden) return null;
  return <ChatWidget />;
};

/** Ops AI — /admin-sara + /portal-admin (not login/invite). Outside layout so nav keeps the thread. */
const AdminSiteWideChatWidget = () => {
  const location = useLocation();
  const path = location.pathname;
  const onAdminSara = path === '/admin-sara' || path.startsWith('/admin-sara/');
  const onPortalAdmin = path === '/portal-admin' || path.startsWith('/portal-admin/');
  const isAuthSurface =
    path === '/admin-sara/login'
    || path === '/admin-sara/forgot-password'
    || path.startsWith('/admin-sara/invite')
    || path.startsWith('/admin-sara/reset-password');
  if ((!onAdminSara && !onPortalAdmin) || isAuthSurface) return null;
  if (!localStorage.getItem('adminToken')) return null;
  return <AdminAiChatPermissionGate />;
};

/** Hide Ops AI FAB when the admin lacks STORE_ADMIN_AI_OPEN (main/unscoped still see it). */
const AdminAiChatPermissionGate = () => {
  const { ready, hasAny, isMainAdmin, unscopedFullAccess } = useAdminPermissions();
  if (!ready) return null;
  if (!isMainAdmin && !unscopedFullAccess && !hasAny('STORE_ADMIN_AI_OPEN')) return null;
  return <AdminAiChatWidget />;
};

/** Old `/portal-admin/projects/:code`-style deep links (bookmarks, notification
 * emails, Sara AI redirect links) still exist — redirect them to the workspace's
 * `?project=` query-param scheme rather than 404ing. */
const RedirectToAdminWorkspaceProject = () => {
  const { code } = useParams();
  return <Navigate to={`/portal-admin/workspace-preview?project=${encodeURIComponent(code ?? '')}`} replace />;
};

/** Client-side equivalent of the above, for old `/portal/projects/:code` links. */
const RedirectToClientWorkspaceProject = () => {
  const { code } = useParams();
  return <Navigate to={`/portal/workspace-preview?project=${encodeURIComponent(code ?? '')}`} replace />;
};

/** Route outlet boundary: a render error in one page resets on navigation instead of whitescreening. */
const RouteErrorBoundary = ({ children }: { children: React.ReactNode }) => {
  const location = useLocation();
  return <ErrorBoundary resetKey={location.pathname}>{children}</ErrorBoundary>;
};

const App = () =>
  SITE_UNDER_MAINTENANCE ? (
    <Maintenance />
  ) : (
  <ErrorBoundary>
  <QueryClientProvider client={queryClient}>
    <CurrencyProvider>
    <LoadingProvider>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <ThemeRoute />
        <ChatPageContextProvider>
        <ScrollToTop />
        <AuthSessionListener />
        <VisitTracker />
        <SiteWideChatWidget />
        <AdminSiteWideChatWidget />
        <RouteErrorBoundary>
        <Routes>
          <Route path="/" element={<ThemedHome />} />
          <Route path="/categories" element={<ThemedCategories />} />
          <Route path="/category/*" element={<ThemedCategory />} />
          <Route path="/products" element={<ThemedProducts />} />
          <Route path="/product/:slug" element={<ProductDetail />} />
          <Route path="/cart" element={<Cart />} />
          <Route path="/checkout" element={<Checkout />} />
          <Route path="/wishlist" element={<Wishlist />} />
          <Route path="/login" element={<Login />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/orders/:id" element={<OrderDetail />} />
          <Route path="/order-confirmation/:id" element={<OrderConfirmation />} />
          <Route path="/testimonial/:linkId" element={<TestimonialSubmit />} />
          <Route path="/pay" element={<PaymentPage />} />
          <Route path="/pay/:code" element={<PaymentPage />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/about" element={<About />} />
          <Route path="/faq" element={<FAQ />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/marketing-terms" element={<MarketingTerms />} />
          <Route path="/unsubscribe" element={<Unsubscribe />} />
          <Route path="/chat" element={<ChatOnWhatsApp />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/data-deletion" element={<DataDeletion />} />
          <Route path="/delete-account" element={<DataDeletion />} />
          <Route path="/shipping" element={<Shipping />} />
          <Route path="/customize" element={<Customize />} />
          <Route path="/custom-design" element={<CustomDesign />} />
          <Route path="/make-your-own" element={<MakeYourOwn />} />
          <Route path="/custom-product/:id" element={<CustomProductDetail />} />
          <Route path="/custom-product" element={<CustomProductDetail />} />
          <Route path="/blog" element={<Blog />} />
          <Route path="/blog/:id" element={<BlogDetail />} />
          <Route path="/inquiry" element={<Inquiry />} />
          
          {/* Manufacturing Portal (client side) */}
          <Route path="/portal" element={<PortalGuard><PortalHome /></PortalGuard>} />
          <Route path="/portal/workspace-preview" element={<PortalGuard><ClientWorkspacePreview /></PortalGuard>} />
          <Route path="/portal/projects/:code" element={<PortalGuard><RedirectToClientWorkspaceProject /></PortalGuard>} />
          <Route path="/portal/workspace" element={<PortalGuard><Navigate to="/portal" replace /></PortalGuard>} />
          <Route path="/portal/quotation" element={<PortalGuard><Navigate to="/portal" replace /></PortalGuard>} />
          <Route path="/portal/messages" element={<PortalGuard><PortalMessages /></PortalGuard>} />
          <Route path="/portal/activity" element={<PortalGuard><PortalActivity /></PortalGuard>} />
          <Route path="/portal/files" element={<PortalGuard><PortalFiles /></PortalGuard>} />
          <Route path="/portal/profile" element={<PortalGuard><PortalProfile /></PortalGuard>} />
          <Route path="/portal/settings" element={<PortalGuard><PortalSettings /></PortalGuard>} />
          <Route path="/portal/threads" element={<PortalGuard><PortalThreads /></PortalGuard>} />
          <Route path="/portal/drafts" element={<PortalGuard><Navigate to="/portal" replace /></PortalGuard>} />
          <Route path="/portal/brief" element={<PortalGuard><Navigate to="/portal" replace /></PortalGuard>} />
          <Route path="/portal/moodboards" element={<PortalGuard><Navigate to="/portal" replace /></PortalGuard>} />
          <Route path="/portal/pins" element={<PortalGuard><Navigate to="/portal" replace /></PortalGuard>} />
          <Route path="/portal/invoices" element={<PortalGuard><PortalInvoices /></PortalGuard>} />
          <Route path="/portal/payment-history" element={<PortalGuard><PortalPaymentHistory /></PortalGuard>} />

          {/* Manufacturing Portal — ADMIN side (store admin auth + portal access flag) */}
          <Route path="/portal-admin" element={<ProtectedPortalAdminRoute><PortalAdminDashboard /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/projects" element={<ProtectedPortalAdminRoute><AdminClientWorkspacePreview /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/workspace-preview" element={<ProtectedPortalAdminRoute><AdminClientWorkspacePreview /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/assignments" element={<ProtectedPortalAdminRoute><ProtectedSuperAdminRoute><PortalAdminAssignments /></ProtectedSuperAdminRoute></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/projects/:code" element={<ProtectedPortalAdminRoute><RedirectToAdminWorkspaceProject /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/inquiries" element={<ProtectedPortalAdminRoute><PortalAdminInquiries /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/inquiries/:id" element={<ProtectedPortalAdminRoute><PortalAdminInquiryDetail /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/inquiry-form" element={<ProtectedPortalAdminRoute><PortalAdminInquiryForm /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/inquiry-content" element={<ProtectedPortalAdminRoute><PortalAdminInquiryContent /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/quotations" element={<ProtectedPortalAdminRoute><PortalAdminQuotations /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/payment-links" element={<ProtectedPortalAdminRoute><PortalAdminPaymentLinks /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/payment-history" element={<ProtectedPortalAdminRoute><PortalAdminPaymentHistory /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/quote-editor/new" element={<ProtectedPortalAdminRoute><PortalAdminQuoteBuilder /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/quote-editor/:reference" element={<ProtectedPortalAdminRoute><PortalAdminQuoteBuilder /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/quotations/:project" element={<ProtectedPortalAdminRoute><Navigate to="/portal-admin/quotations" replace /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/forms" element={<ProtectedPortalAdminRoute><PortalAdminForms /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/forms/:id" element={<ProtectedPortalAdminRoute><PortalAdminFormBuilder /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/invoices" element={<ProtectedPortalAdminRoute><PortalAdminInvoices /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/tech-packs" element={<ProtectedPortalAdminRoute><PortalAdminTechPacks /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/clients" element={<ProtectedPortalAdminRoute><PortalAdminClients /></ProtectedPortalAdminRoute>} />
          <Route path="/portal-admin/settings" element={<ProtectedPortalAdminRoute><PortalAdminSettings /></ProtectedPortalAdminRoute>} />

          {/* Admin Routes */}
          <Route path="/admin-sara/login" element={<AdminLogin />} />
          <Route path="/admin-sara/forgot-password" element={<AdminForgotPassword />} />
          <Route path="/admin-sara/reset-password/:token" element={<AdminResetPassword />} />
          <Route path="/admin-sara/invite/:token" element={<AdminInvite />} />
          <Route 
            path="/admin-sara" 
            element={
              <ProtectedAdminRoute>
                <AdminDashboard />
              </ProtectedAdminRoute>
            } 
          />
          <Route
            path="/admin-sara/payments"
            element={
              <ProtectedAdminRoute mainAdminOnly>
                <AdminPlatformPayments />
              </ProtectedAdminRoute>
            }
          />
          <Route 
            path="/admin-sara/products" 
            element={
              <ProtectedAdminRoute>
                <AdminProducts />
              </ProtectedAdminRoute>
            } 
          />
          <Route
            path="/admin-sara/products/edit/:id"
            element={
              <ProtectedAdminRoute>
                <AdminProductEdit />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/maintenance"
            element={
              <ProtectedAdminRoute>
                <MaintenancePlan />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/fabrics"
            element={
              <ProtectedAdminRoute>
                <AdminFabrics />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/designs" 
            element={
              <ProtectedAdminRoute>
                <AdminDesigns />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/cms" 
            element={
              <ProtectedAdminRoute>
                <AdminCMS />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/blog" 
            element={
              <ProtectedAdminRoute>
                <AdminBlog />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/homepage-blogs" 
            element={
              <ProtectedAdminRoute>
                <AdminHomepageBlogs />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/faq" 
            element={
              <ProtectedAdminRoute>
                <AdminFAQ />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/custom-config"
            element={
              <ProtectedAdminRoute>
                <AdminCustomConfig />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/ai-context"
            element={
              <ProtectedAdminRoute>
                <AdminAiContext />
              </ProtectedAdminRoute>
            }
          />
          <Route 
            path="/admin-sara/categories" 
            element={
              <ProtectedAdminRoute>
                <AdminCategories />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/categories/new" 
            element={
              <ProtectedAdminRoute>
                <AdminCategoryForm />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/categories/new/:parentId" 
            element={
              <ProtectedAdminRoute>
                <AdminCategoryForm />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/categories/edit/:id" 
            element={
              <ProtectedAdminRoute>
                <AdminCategoryForm />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/users" 
            element={
              <ProtectedAdminRoute>
                <AdminUsers />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/admins" 
            element={
              <ProtectedSuperAdminRoute>
                <AdminAdmins />
              </ProtectedSuperAdminRoute>
            } 
          />
          <Route
            path="/admin-sara/roles"
            element={
              <ProtectedSuperAdminRoute>
                <AdminRoles />
              </ProtectedSuperAdminRoute>
            }
          />
          <Route 
            path="/admin-sara/coupons" 
            element={
              <ProtectedAdminRoute>
                <AdminCoupons />
              </ProtectedAdminRoute>
            } 
          />
          <Route 
            path="/admin-sara/shipping" 
            element={
              <ProtectedAdminRoute>
                <AdminShipping />
              </ProtectedAdminRoute>
            } 
          />
          <Route
            path="/admin-sara/contact-submissions"
            element={
              <ProtectedAdminRoute>
                <AdminContactSubmissions />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/orders"
            element={
              <ProtectedAdminRoute>
                <AdminOrders />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/orders/:id"
            element={
              <ProtectedAdminRoute>
                <AdminOrderDetail />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/business-config"
            element={
              <ProtectedAdminRoute>
                <AdminBusinessConfig />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/payment-config"
            element={
              <ProtectedAdminRoute>
                <AdminPaymentConfig />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/currency-multipliers"
            element={
              <ProtectedAdminRoute>
                <AdminCurrencyMultipliers />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp"
            element={
              <ProtectedAdminRoute>
                <WhatsAppOverview />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp/send"
            element={
              <ProtectedAdminRoute>
                <WhatsAppSend />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp/pricing"
            element={
              <ProtectedAdminRoute>
                <WhatsAppPricing />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp/messages"
            element={
              <ProtectedAdminRoute>
                <WhatsAppMessages />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp/bot"
            element={
              <ProtectedAdminRoute>
                <WhatsAppBot />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp/incoming"
            element={
              <ProtectedAdminRoute>
                <WhatsAppIncoming />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp/broadcasts"
            element={
              <ProtectedAdminRoute>
                <WhatsAppBroadcasts />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp/broadcasts/new"
            element={
              <ProtectedAdminRoute>
                <WhatsAppBroadcastNew />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp/broadcasts/:id"
            element={
              <ProtectedAdminRoute>
                <WhatsAppBroadcastDetail />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp/templates"
            element={
              <ProtectedAdminRoute>
                <WhatsAppTemplates />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp/templates/new"
            element={
              <ProtectedAdminRoute>
                <WhatsAppTemplateEditor />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/whatsapp/templates/:key/edit"
            element={
              <ProtectedAdminRoute>
                <WhatsAppTemplateEditor />
              </ProtectedAdminRoute>
            }
          />
          <Route path="/admin-sara/whatsapp-cloud" element={<Navigate to="/admin-sara/whatsapp" replace />} />
          <Route
            path="/admin-sara/notifications"
            element={
              <ProtectedAdminRoute>
                <AdminNotificationCenter />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/logs"
            element={
              <ProtectedAdminRoute>
                <AdminLogs />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/logs/rca"
            element={
              <ProtectedAdminRoute>
                <AdminIncidentRca />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/logs/snapshots"
            element={
              <ProtectedAdminRoute>
                <AdminDbSnapshots />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/runtime-config"
            element={
              <ProtectedAdminRoute>
                <AdminRuntimeConfig />
              </ProtectedAdminRoute>
            }
          />

          <Route
            path="/admin-sara/marketplace"
            element={
              <ProtectedAdminRoute>
                <AdminMarketplace />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin-sara/marketplace/:key"
            element={
              <ProtectedAdminRoute>
                <AdminMarketplaceItem />
              </ProtectedAdminRoute>
            }
          />

          <Route path="*" element={<NotFound />} />
        </Routes>
        </RouteErrorBoundary>
        </ChatPageContextProvider>
      </BrowserRouter>
    </TooltipProvider>
    </LoadingProvider>
    </CurrencyProvider>
  </QueryClientProvider>
  </ErrorBoundary>
  );

export default App;
