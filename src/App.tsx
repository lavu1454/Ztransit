/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout.tsx';
import { TransitProvider } from './context/TransitContext.tsx';
import { AlertsPage } from './pages/AlertsPage.tsx';
import { CompanionPage } from './pages/CompanionPage.tsx';
import { InspectorPage } from './pages/InspectorPage.tsx';
import { LivePage } from './pages/LivePage.tsx';
import { PlannerPage } from './pages/PlannerPage.tsx';
import { RoutesPage } from './pages/RoutesPage.tsx';
import { SourcesPage } from './pages/SourcesPage.tsx';
import { StopsPage } from './pages/StopsPage.tsx';

export default function App() {
  return (
    <TransitProvider>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<PlannerPage />} />
            <Route path="/track" element={<CompanionPage />} />
            <Route path="/buses" element={<CompanionPage />} />
            <Route path="/companion" element={<CompanionPage />} />
            <Route path="/routes" element={<RoutesPage />} />
            <Route path="/stops" element={<StopsPage />} />
            <Route path="/live" element={<LivePage />} />
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/inspector" element={<InspectorPage />} />
            <Route path="/sources" element={<SourcesPage />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </TransitProvider>
  );
}
