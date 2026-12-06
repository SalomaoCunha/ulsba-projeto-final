import React from 'react';

// Aviso mostrado quando os dados de uma página não carregam (API em baixo,
// sessão expirada, ...). Antes, nesses casos, as listas ficavam simplesmente
// vazias — o utilizador não distinguia "não há dados" de "falhou".
const AvisoFalhaCarregamento: React.FC<{ mensagem: string | null }> = ({ mensagem }) => {
  if (!mensagem) return null;
  return (
    <div className="alert alert-warning d-flex flex-wrap justify-content-between align-items-center gap-2" role="alert">
      <span>
        <i className="bi bi-exclamation-triangle-fill me-2"></i>
        {mensagem}
      </span>
      <button type="button" className="btn btn-sm btn-outline-dark" onClick={() => window.location.reload()}>
        Tentar novamente
      </button>
    </div>
  );
};

export default AvisoFalhaCarregamento;
