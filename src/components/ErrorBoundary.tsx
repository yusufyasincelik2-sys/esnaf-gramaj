import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  isChunkError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, isChunkError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    const msg = error?.message || 'Beklenmeyen bir hata oluştu.';
    const isChunkError =
      error?.name === 'ChunkLoadError' ||
      /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
        msg,
      );
    return { hasError: true, isChunkError, message: msg };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('ErrorBoundary caught:', error, info);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="bootstrap-error-box">
          <h1 className="bootstrap-error-title">
            {this.state.isChunkError ? 'Uygulama Güncellendi' : 'Bir Sorun Oluştu'}
          </h1>
          <p className="bootstrap-error-desc">
            {this.state.isChunkError
              ? 'Yeni sürüm yüklendiği için sayfanın yenilenmesi gerekiyor. Verileriniz cihazınızda güvendedir.'
              : 'Uygulama beklenmeyen bir hatayla karşılaştı. Verileriniz cihazınızda güvendedir; sayfayı yenileyerek devam edebilirsiniz.'}
          </p>
          <pre className="bootstrap-error-pre">{this.state.message}</pre>
          <button
            type="button"
            className="btn primary"
            onClick={() => window.location.reload()}
          >
            Sayfayı Yenile
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
