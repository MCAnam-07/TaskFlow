import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createAppContainer } from '@/app/container';
import App from '@/App';
import { DexieStorageAdapter } from '@/infrastructure/storage/dexie/dexie-storage.adapter';
import { useAppStore } from '@/presentation/store/app-store';
import { generateUuid } from '@/presentation/lib/utils';

describe('UI Component Integration (React Testing Library)', () => {
  it('renders onboarding auth screen, registers a local UMKM account, and navigates to Dashboard & Productivity', async () => {
    const storage = new DexieStorageAdapter(`tf_ui_${generateUuid()}`);
    const container = await createAppContainer({ storage });

    useAppStore.setState({
      container,
      initialized: true,
      initError: null,
      hasUsers: false,
      session: null,
      activeBusiness: null,
      userBusinesses: [],
      businessSettings: null,
      activeRoute: 'dashboard',
    });

    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByText(/Atur Pekerjaan\. Otomatiskan Proses\. Kembangkan Usaha\./i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Nama Pemilik/i), 'Dian Pertiwi');
    await user.type(screen.getByLabelText(/Email Pemilik/i), 'dian@kuetradisional.id');
    await user.clear(screen.getByLabelText(/Username \*/i));
    await user.type(screen.getByLabelText(/Username \*/i), 'dian.umkm');
    await user.type(screen.getByLabelText(/Password Lokal/i), 'Password123!');
    await user.type(screen.getByLabelText(/Nama Usaha/i), 'Kue Tradisional Dian');
    await user.click(screen.getByRole('button', { name: /Buat Akun & Mulai Gunakan Offline/i }));

    await waitFor(
      () => {
        expect(screen.getByText('Dashboard Operasional')).toBeInTheDocument();
      },
      { timeout: 8000 },
    );

    // Navigate to Productivity Center
    await user.click(screen.getByTestId('nav-productivity'));
    await waitFor(() => {
      expect(screen.getByText('Pusat Produktivitas')).toBeInTheDocument();
    });

    // Create a new task via modal
    await user.click(screen.getByTestId('btn-new-task'));
    await user.type(screen.getByLabelText(/Judul Tugas/i), 'Siapkan adonan kue lapis');
    await user.click(screen.getByTestId('btn-save-task'));

    await waitFor(() => {
      expect(screen.getByText('Siapkan adonan kue lapis')).toBeInTheDocument();
    });

    await storage.close();
  });
});
