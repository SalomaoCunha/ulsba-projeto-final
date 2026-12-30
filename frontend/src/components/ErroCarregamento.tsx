interface Props {
  // O que falhou, ex.: "Não foi possível carregar os utentes."
  titulo: string;
  // Motivo devolvido pelo apiClient.
  detalhe?: string;
  onTentarNovamente: () => void;
}

// Mostrado quando um pedido ao servidor falha, em vez de uma lista vazia: "sem
// utentes" e "não foi possível carregar os utentes" são coisas diferentes.
export default function ErroCarregamento({ titulo, detalhe, onTentarNovamente }: Props) {
  return (
    <div className="alert alert-danger d-flex flex-wrap align-items-center justify-content-between gap-3" role="alert">
      <div>
        <div className="fw-semibold"><i className="bi bi-cloud-slash me-2" aria-hidden="true" />{titulo}</div>
        {detalhe && <div className="small">{detalhe}</div>}
      </div>
      <button type="button" className="btn btn-outline-danger btn-sm" onClick={onTentarNovamente}>
        <i className="bi bi-arrow-clockwise me-1" aria-hidden="true" />Tentar novamente
      </button>
    </div>
  );
}
