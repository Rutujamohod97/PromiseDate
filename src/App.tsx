/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { WorkspaceProvider, useWorkspace } from './context/WorkspaceContext';
import { AppLayout } from './components/Layout';
import { OverviewPage } from './features/dashboard/OverviewPage';
import { OrdersPage } from './features/orders/OrdersPage';
import { PromiseDatePage } from './features/promisedate/PromiseDatePage';
import { ProductionPlanningPage } from './features/production/ProductionPlanningPage';
import { FactoryResourcesPage } from './features/factory/FactoryResourcesPage';
import { DisruptionOSPage } from './features/disruptionos/DisruptionOSPage';
import { ScenarioComparisonPage } from './features/scenarios/ScenarioComparisonPage';
import { AnalyticsPage } from './features/analytics/AnalyticsPage';
import { SettingsPage } from './features/settings/SettingsPage';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F5F7FA] p-6">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 space-y-3">
            <h1 className="text-base font-semibold text-[#172033]">
              Application Recovery Notice
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-md bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#152B47]"
            >
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const RoutedWorkspace: React.FC = () => {
  const { route } = useWorkspace();

  return (
    <AppLayout>
      {route === '/dashboard' && <OverviewPage />}
      {route === '/orders' && <OrdersPage />}
      {route === '/promisedate' && <PromiseDatePage />}
      {route === '/production' && <ProductionPlanningPage />}
      {route === '/factory' && <FactoryResourcesPage />}
      {route === '/disruptionos' && <DisruptionOSPage />}
      {route === '/scenarios' && <ScenarioComparisonPage />}
      {route === '/analytics' && <AnalyticsPage />}
      {route === '/settings' && <SettingsPage />}
    </AppLayout>
  );
};

export default function App() {
  return (
    <AppErrorBoundary>
      <WorkspaceProvider>
        <RoutedWorkspace />
      </WorkspaceProvider>
    </AppErrorBoundary>
  );
}
