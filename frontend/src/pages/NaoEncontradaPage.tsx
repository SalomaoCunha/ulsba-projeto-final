import { Link } from 'react-router-dom';

// Endereço que não existe na aplicação.
export default function NaoEncontradaPage() {
  return (
    <div className="h-100 d-flex flex-column align-items-center justify-content-center text-center gap-2 p-3">
      <i className="bi bi-signpost text-success" style={{ fontSize: '2.5rem' }} aria-hidden="true" />
      <h1 className="h4 fw-bold text-dark mb-0">Página não encontrada</h1>
      <p className="text-muted small mb-2">O endereço não existe ou mudou de sítio.</p>
      <Link to="/" className="btn btn-success">Voltar ao início</Link>
    </div>
  );
}
