'use client';
// src/components/ui/ErrorBoundary.tsx
// Hemaxxx9 FIX-5: Component-level Error Boundary.
// Without this, a runtime error in NotificationBell or CheckoutPage
// crashes the entire admin dashboard or checkout flow.
//
// Usage:
//   <ErrorBoundary fallback={<NotificationBellFallback />}>
//     <NotificationBell />
//   </ErrorBoundary>

import React from 'react';

interface Props {
  children:  React.ReactNode;
  fallback?: React.ReactNode;
  onError?:  (error: Error, info: React.ErrorInfo) => void;
}

interface State {
  hasError: boolean;
  error?:   Error;
}

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    this.props.onError?.(error, info);
    console.error('[ErrorBoundary] Caught error:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback ?? (
        <div className="p-4 text-red-600 border border-red-200 rounded-md text-sm">
          حدث خطأ في تحميل هذا القسم. يرجى تحديث الصفحة.
        </div>
      );
    }
    return this.props.children;
  }
}

export default ErrorBoundary;
