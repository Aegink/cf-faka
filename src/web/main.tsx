import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { Toaster } from "@/components/ui/sonner";
import { ShopLayout } from "@/components/shop-layout";
import { AdminLayout } from "@/components/admin-layout";
import { Empty } from "@/components/common";
import { SiteProvider } from "@/lib/site";
import HomePage from "@/pages/shop/home";
import ProductPage from "@/pages/shop/product";
import OrderPage from "@/pages/shop/order";
import QueryPage from "@/pages/shop/query";
import "./index.css";

const LoginPage = lazy(() => import("@/pages/admin/login"));
const DashboardPage = lazy(() => import("@/pages/admin/dashboard"));
const CategoriesPage = lazy(() => import("@/pages/admin/categories"));
const ProductsPage = lazy(() => import("@/pages/admin/products"));
const CardsPage = lazy(() => import("@/pages/admin/cards"));
const OrdersPage = lazy(() => import("@/pages/admin/orders"));
const CouponsPage = lazy(() => import("@/pages/admin/coupons"));
const ChannelsPage = lazy(() => import("@/pages/admin/channels"));
const SettingsPage = lazy(() => import("@/pages/admin/settings"));
const MigratePage = lazy(() => import("@/pages/admin/migrate"));
const DesignPage = lazy(() => import("@/pages/admin/design"));
const SupplyPage = lazy(() => import("@/pages/admin/supply"));
const NotifyPage = lazy(() => import("@/pages/admin/notify"));
const UpstreamPage = lazy(() => import("@/pages/admin/upstream"));
const ProductSetupPage = lazy(() => import("@/pages/admin/product-setup"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SiteProvider>
      <BrowserRouter>
        <Suspense fallback={null}>
          <Routes>
            <Route element={<ShopLayout />}>
              <Route index element={<HomePage />} />
              <Route path="product/:id" element={<ProductPage />} />
              <Route path="order/:no" element={<OrderPage />} />
              <Route path="query" element={<QueryPage />} />
              <Route path="*" element={<Empty>页面不存在</Empty>} />
            </Route>
            <Route path="admin/login" element={<LoginPage />} />
            <Route path="admin" element={<AdminLayout />}>
              <Route index element={<DashboardPage />} />
              <Route path="orders" element={<OrdersPage />} />
              <Route path="categories" element={<CategoriesPage />} />
              <Route path="products" element={<ProductsPage />} />
              <Route path="cards" element={<CardsPage />} />
              <Route path="coupons" element={<CouponsPage />} />
              <Route path="channels" element={<ChannelsPage />} />
              <Route path="design" element={<DesignPage />} />
              <Route path="supply" element={<SupplyPage />} />
              <Route path="notify" element={<NotifyPage />} />
              <Route path="upstream" element={<UpstreamPage />} />
              <Route path="products/:id/setup" element={<ProductSetupPage />} />
              <Route path="migrate" element={<MigratePage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
      <Toaster richColors position="top-center" />
    </SiteProvider>
  </StrictMode>,
);
