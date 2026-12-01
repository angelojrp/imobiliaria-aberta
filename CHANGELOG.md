# Changelog

## [0.3.0](https://github.com/angelojrp/open-real-estate/compare/v0.2.0...v0.3.0) (2026-12-01)


### Novidades

* **wizard:** cria o e-mail de envio no caminho automático ([64f347d](https://github.com/angelojrp/open-real-estate/commit/64f347d152997ff24dbdc620c48182fcb78d5933))
* **wizard:** cria o e-mail de envio no caminho automático ([fb49a51](https://github.com/angelojrp/open-real-estate/commit/fb49a51efcbc071140bfb9933b55ef0a8704a69e)), closes [#120](https://github.com/angelojrp/open-real-estate/issues/120)


### Correções

* **wizard:** tira a marca da caixa antes de qualquer chamada depois de uma recusa ([6600457](https://github.com/angelojrp/open-real-estate/commit/66004573db24435b87bc53df97b56b47c1a2ae06)), closes [#120](https://github.com/angelojrp/open-real-estate/issues/120)

## [0.2.0](https://github.com/angelojrp/open-real-estate/compare/v0.1.0...v0.2.0) (2026-12-01)


### Novidades

* **auth:** configura o e-mail de envio no /instalar e no painel ([f94eb56](https://github.com/angelojrp/open-real-estate/commit/f94eb56117811064b4eaece524a793730e21d891)), closes [#107](https://github.com/angelojrp/open-real-estate/issues/107)
* **auth:** cria o acesso do dono com passkey no /instalar e inicia sem SMTP ([0084fd6](https://github.com/angelojrp/open-real-estate/commit/0084fd63b53885caef96d28490106f238c92947e)), closes [#106](https://github.com/angelojrp/open-real-estate/issues/106)
* **wizard:** cria o wizard de instalação com a escolha do provedor e o caminho guiado ([ce5718e](https://github.com/angelojrp/open-real-estate/commit/ce5718eb467f3bb79af460bbd665c08caed198eb)), closes [#108](https://github.com/angelojrp/open-real-estate/issues/108)
* **wizard:** instala o site pela API da hospedagem, com retomada e desfazer ([0e495b0](https://github.com/angelojrp/open-real-estate/commit/0e495b00f5b01d820e75c87050c5f07ac83e2964)), closes [#109](https://github.com/angelojrp/open-real-estate/issues/109)
* **wizard:** instalação assistida por provedor ([b947327](https://github.com/angelojrp/open-real-estate/commit/b947327d6d84ec763a416266fe2cc4df12b7e81d))


### Correções

* **auth:** retoma o acesso do dono no /instalar antes da passkey ([4a035f5](https://github.com/angelojrp/open-real-estate/commit/4a035f52a1131d73d160e8c15a51efc6b6362567)), closes [#118](https://github.com/angelojrp/open-real-estate/issues/118)
* **release:** instala as dependências do build com NODE_ENV=production ([979d550](https://github.com/angelojrp/open-real-estate/commit/979d550c28688e93c43b949a954bb28c00a93dda)), closes [#118](https://github.com/angelojrp/open-real-estate/issues/118)
* **release:** passa ao docker o caminho absoluto da pasta de conferência ([f84f5cc](https://github.com/angelojrp/open-real-estate/commit/f84f5cc03b6c4eb20062e1d3ca7aaed75074290d))
* **security:** só reaproveita a senha do e-mail de envio no mesmo servidor e usuário ([11f793e](https://github.com/angelojrp/open-real-estate/commit/11f793ebbc15c3042d3c9f8af9043d6e945db4be))
* **wizard:** avisa que retomar uma instalação concluída troca as chaves do site ([4fa0102](https://github.com/angelojrp/open-real-estate/commit/4fa01023e226028b6954cd0c11249a972d1bb8a2))
* **wizard:** conclui a instalação automática depois de falha, retomada e nova versão ([814524d](https://github.com/angelojrp/open-real-estate/commit/814524d21efd4ef03fd89cebf4e8168c1234042e)), closes [#118](https://github.com/angelojrp/open-real-estate/issues/118)
* **wizard:** refaz a troca de senha que falhou e não perde o ZIP de uma instalação retomada ([a01ad7b](https://github.com/angelojrp/open-real-estate/commit/a01ad7bf1af4e8e63d14553502e7646d86aee318)), closes [#109](https://github.com/angelojrp/open-real-estate/issues/109)

## 0.1.0 (2026-11-30)


### Novidades

* ajusta cache, confirmações e menu do site ([61322f3](https://github.com/angelojrp/open-real-estate/commit/61322f3fad356f9913850ffa741be2ebffa539ab)), closes [#90](https://github.com/angelojrp/open-real-estate/issues/90)
* autenticação do painel com passkey, link por e-mail e papéis ([fde0770](https://github.com/angelojrp/open-real-estate/commit/fde077021bb3b295c2f27ad3b599f3ffe1ff1a53))
* cadastro e publicação de imóveis e ofertas ([c7d592b](https://github.com/angelojrp/open-real-estate/commit/c7d592b6d4b63b55bd5ea88e9e77259e6ae281ee))
* campos adicionais por tipo de imóvel ([8058d12](https://github.com/angelojrp/open-real-estate/commit/8058d129113346bf5cb2f62b9e72bdc10a8004e6)), closes [#18](https://github.com/angelojrp/open-real-estate/issues/18)
* **catalog:** aceita área decimal e neutraliza exemplos do painel ([7c3a41b](https://github.com/angelojrp/open-real-estate/commit/7c3a41b3c7555c1ecc85af9097d51164ab7e5a53)), closes [#73](https://github.com/angelojrp/open-real-estate/issues/73)
* catálogo público com busca por finalidade, tipo e localidade ([fb50005](https://github.com/angelojrp/open-real-estate/commit/fb5000576c6e0cb9d0cb23ade0b5be0965db564f))
* cria a página da equipe de corretores ([99f95c4](https://github.com/angelojrp/open-real-estate/commit/99f95c47228a33ee6160a377036d559894440d4f))
* cria a página da equipe de corretores ([6c7036b](https://github.com/angelojrp/open-real-estate/commit/6c7036b08385ad5a005028c16495236e76e465df)), closes [#67](https://github.com/angelojrp/open-real-estate/issues/67)
* cria a página de contato sem formulário ([d32e250](https://github.com/angelojrp/open-real-estate/commit/d32e2504a53698dd3395d060b130a9700a87361f))
* cria a página de contato sem formulário ([fded994](https://github.com/angelojrp/open-real-estate/commit/fded99404891ae06415d8f0b440cacb01189b9cb)), closes [#68](https://github.com/angelojrp/open-real-estate/issues/68)
* cria a página do imóvel com galeria e contato por WhatsApp ([cac3a71](https://github.com/angelojrp/open-real-estate/commit/cac3a71e2edc9a42aac5713f938e0ecabd46bf08)), closes [#21](https://github.com/angelojrp/open-real-estate/issues/21)
* cria a página do imóvel e mostra cada imóvel uma vez na busca ([b92b87f](https://github.com/angelojrp/open-real-estate/commit/b92b87f8f5b21f2c0a25ed2d7e67d0fc187950b8))
* cria a página Sobre com a história da imobiliária ([c6ad0b2](https://github.com/angelojrp/open-real-estate/commit/c6ad0b2fc65a850c66a3233344ff970620f8b426))
* cria a página Sobre com a história da imobiliária ([4d5823d](https://github.com/angelojrp/open-real-estate/commit/4d5823d8fe63b174e0903eb09218690ec8d4b4ca)), closes [#66](https://github.com/angelojrp/open-real-estate/issues/66)
* editar identidade visual e contatos do site no painel ([#13](https://github.com/angelojrp/open-real-estate/issues/13)) ([5c1cd5b](https://github.com/angelojrp/open-real-estate/commit/5c1cd5b8c2d1d0ec86a78319e4d35d6abbefb3fc))
* editar identidade visual e contatos do site no painel ([#13](https://github.com/angelojrp/open-real-estate/issues/13)) ([7e5ac96](https://github.com/angelojrp/open-real-estate/commit/7e5ac96e430c5a260d2d072790b6b00f2cc7433e))
* fotos do anúncio com ordem e foto principal ([d50fd55](https://github.com/angelojrp/open-real-estate/commit/d50fd55b4f606133c46a95ae286d027a2db873d0)), closes [#16](https://github.com/angelojrp/open-real-estate/issues/16)
* gera o tema a partir da cor principal com contraste garantido ([9ecd0f8](https://github.com/angelojrp/open-real-estate/commit/9ecd0f853376eac0b8838eb0e9c4346f5327b8ac))
* gera o tema a partir da cor principal com contraste garantido ([f536662](https://github.com/angelojrp/open-real-estate/commit/f536662ea67647a224ebe7c5ea76f5ee3fb833fd)), closes [#63](https://github.com/angelojrp/open-real-estate/issues/63)
* gera versões reduzidas das imagens e a imagem de compartilhamento ([070841d](https://github.com/angelojrp/open-real-estate/commit/070841d36c7966f2633c0a0754c8fe3da6c9f67d))
* gera versões reduzidas das imagens e a imagem de compartilhamento ([c001eff](https://github.com/angelojrp/open-real-estate/commit/c001eff55e8be4e28aa4751573b5704a7aa78671)), closes [#64](https://github.com/angelojrp/open-real-estate/issues/64)
* identidade visual e páginas institucionais ([39e3039](https://github.com/angelojrp/open-real-estate/commit/39e3039f449d87d3e86ebaa5b8dc30cad3c6941e))
* implementa a autenticação do painel com passkey, link por e-mail e papéis ([6809ffe](https://github.com/angelojrp/open-real-estate/commit/6809ffe99769e1bf5e6d5c447d93dbfec44f1142))
* inclui a referência pública na busca por localidade ([807f812](https://github.com/angelojrp/open-real-estate/commit/807f8129bca282a504af122ee40ce579fefecd24)), closes [#76](https://github.com/angelojrp/open-real-estate/issues/76)
* instalador guiado com verificação do ambiente e identidade inicial ([#11](https://github.com/angelojrp/open-real-estate/issues/11)) ([c3a74ee](https://github.com/angelojrp/open-real-estate/commit/c3a74ee9723b244523c4c2f1000c4ed475a98285))
* localização do imóvel com precisão exibida ([#17](https://github.com/angelojrp/open-real-estate/issues/17)) ([5f7ce65](https://github.com/angelojrp/open-real-estate/commit/5f7ce6519f8b5655a27c4d11a5ac4d3ac9b6d89b))
* mostra cada imóvel uma única vez na busca ([a758863](https://github.com/angelojrp/open-real-estate/commit/a75886356c851a2d8f2381fd16f1141759931c74)), closes [#74](https://github.com/angelojrp/open-real-estate/issues/74)
* oferece aparência clara, escura ou automática ([c3a2343](https://github.com/angelojrp/open-real-estate/commit/c3a2343c7b964ef7cd6ae282493965fbdc27f75d))
* oferece aparência clara, escura ou automática ([468068a](https://github.com/angelojrp/open-real-estate/commit/468068acbe846971e5ce74f1329952363dc949fb)), closes [#70](https://github.com/angelojrp/open-real-estate/issues/70)
* onda 1 · acabamento do MVP ([99a1847](https://github.com/angelojrp/open-real-estate/commit/99a1847b4ff8fe3c3ea5bd5ef64342a43ab465ad))
* permite indicar o corretor responsável pelo imóvel ([6da6d43](https://github.com/angelojrp/open-real-estate/commit/6da6d4374518b30bcea55304501b579ffc3d1abf))
* permite indicar o corretor responsável pelo imóvel ([bf61c1f](https://github.com/angelojrp/open-real-estate/commit/bf61c1fea1c9f1d1ed82c3de01a6e56167185d6c)), closes [#71](https://github.com/angelojrp/open-real-estate/issues/71)
* recomeça o projeto com Fastify, TypeScript e MySQL ([1e2a918](https://github.com/angelojrp/open-real-estate/commit/1e2a9181d30045dba22d159bcdab1d80cd7b635c)), closes [#9](https://github.com/angelojrp/open-real-estate/issues/9)
* redesenha a home, os resultados da busca e o rodapé ([4581bf6](https://github.com/angelojrp/open-real-estate/commit/4581bf61c68597651c8d1994e704c3c1f79b4d67))
* redesenha a home, os resultados da busca e o rodapé ([7a3dac6](https://github.com/angelojrp/open-real-estate/commit/7a3dac607cf7b8a90f927da3c31cc31a8d072b34)), closes [#65](https://github.com/angelojrp/open-real-estate/issues/65)
* redesenha o painel com o novo sistema visual ([c170236](https://github.com/angelojrp/open-real-estate/commit/c1702368a7a483867a3e54597b4869f05ea94e6e))
* redesenha o painel com o novo sistema visual ([1b1bbb3](https://github.com/angelojrp/open-real-estate/commit/1b1bbb36983fd2c61314a63b0992117040f15265)), closes [#69](https://github.com/angelojrp/open-real-estate/issues/69)
* registra a confirmação de disponibilidade ao publicar a oferta ([e675ceb](https://github.com/angelojrp/open-real-estate/commit/e675ceb73f62a489cc63822389d38935008b8d45))
* registra e confirma a disponibilidade das ofertas ([039968a](https://github.com/angelojrp/open-real-estate/commit/039968a95536c7d1d3c2334b0fa1d9866a17f157))
* roteiro de atualização e aviso de versão nova no painel ([#24](https://github.com/angelojrp/open-real-estate/issues/24)) ([27d82c1](https://github.com/angelojrp/open-real-estate/commit/27d82c1e1c097edd5f8944384ebe8b341110f1d6))
* roteiro de atualização e aviso de versão nova no painel ([#24](https://github.com/angelojrp/open-real-estate/issues/24)) ([3eaca27](https://github.com/angelojrp/open-real-estate/commit/3eaca271ea3f224c40d5be0412169c5b5f97d816))


### Correções

* acha a última versão fora do histórico da develop e mostra toda mudança incompatível ([1054ad7](https://github.com/angelojrp/open-real-estate/commit/1054ad785e6f21c89513ae8169b3124ce4f66c45))
* confere dist/server.js com require() real em processo filho ([f258247](https://github.com/angelojrp/open-real-estate/commit/f2582474702c03a852d969ac1616c3474bdecfb5))
* fecha conexões ociosas do pool antes do wait_timeout do banco ([bc5c5a7](https://github.com/angelojrp/open-real-estate/commit/bc5c5a70af4c40fd48901d02ead8144de24c0d73))
* formulário antigo não apaga campos adicionais ausentes do envio ([d1dceb8](https://github.com/angelojrp/open-real-estate/commit/d1dceb84df4e5c4f119230e820a0ba6274cd5909))
* garante 4,5:1 da cor do site sobre as abas e os contadores ([398538c](https://github.com/angelojrp/open-real-estate/commit/398538c1e0eee180ef23082238480ff4aa8f815f))
* garante um dono restante quando donos se removem ao mesmo tempo ([0de55b0](https://github.com/angelojrp/open-real-estate/commit/0de55b0e34eb635b5fa0279ce1371abed41b35c8))
* inicia o servidor sem top-level await para o carregador por require() ([2056570](https://github.com/angelojrp/open-real-estate/commit/205657025b1abae493146ed53ef4f3e6660f4fd5))
* não salva a edição da equipe enviada fora do formulário ([422f425](https://github.com/angelojrp/open-real-estate/commit/422f42534ec10c9f07aadaad8c76a9db2b51df0c))
* não salva a edição da equipe enviada fora do formulário ([2b5df98](https://github.com/angelojrp/open-real-estate/commit/2b5df98bb124d61daa26339040959cca47f09514))
* remove top-level await da migração e confere dist/ com require() ([82b77ae](https://github.com/angelojrp/open-real-estate/commit/82b77aebed84646ac961c15e9954361aa0e7e4b1))
