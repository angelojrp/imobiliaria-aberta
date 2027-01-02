# Política de segurança

**Não relate falha de segurança em issue, pull request ou outra página pública.** Os sites instalados ficariam expostos antes de haver correção.

## Como relatar

Use o relato privado do GitHub (*private vulnerability reporting*), que só quem mantém o projeto lê:

1. Entre na sua conta do GitHub. Se não tiver uma, o [guia de participação](CONTRIBUTING.md#1-crie-a-sua-conta-no-github) explica como criar.
2. Abra o [relato privado](https://github.com/angelojrp/imobiliaria-aberta/security/advisories/new) (na aba **Security** do repositório, botão **Report a vulnerability**).
3. Escreva em português ou inglês.

Conte o que a falha permite fazer, os passos para reproduzir e a versão do sistema ("Versão instalada", no fim da página do painel). Mesmo no relato privado, não envie senhas, chaves nem dados de clientes. Na dúvida se é uma falha de segurança, use este canal.

## O que esperar

- O atendimento é voluntário e sem prazo. A conversa segue no próprio relato.
- A correção sai numa versão nova, com a seção **Segurança** nas notas, e o painel dos sites instalados a mostra como atualização de segurança. Só a versão mais recente recebe correções: [atualize o site](docs/guides/updating.md).
- Combine com quem mantém o projeto antes de divulgar os detalhes.

## Conferir o que você baixou

Cada versão traz o SHA-256 dos arquivos e um atestado de que eles saíram deste repositório. Veja como conferir [o ZIP](docs/guides/updating.md#conferir-o-arquivo-baixado-opcional) e [a imagem de contêiner](docs/guides/docker.md#conferir-a-imagem-opcional). Se a conferência falhar, avise pelo relato privado.

## Testes

Teste só na sua própria instalação ou no [ambiente local](README.md#desenvolvimento-local), com dados fictícios. Não teste sites de outras pessoas.

O projeto não opera os sites instalados. Se o problema é de um site específico (senha vazada, dado publicado por engano), avise o dono dele.
