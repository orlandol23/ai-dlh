import type { GuestLesson } from './course';

export const GUEST_COURSE_PT_BR: readonly GuestLesson[] = [
  {
    id: 1,
    title: 'Tentar de novo sem pagar duas vezes',
    topic: 'Idempotência',
    level: 'beginner',
    locale: 'pt-BR',
    estimatedTime: 2,
    content: `
Você toca em **Pagar** e a tela congela. Deu certo? Você toca de novo.

Se o servidor tratar cada toque como um pedido novo, você acabou de pagar duas vezes.

## O problema

Uma resposta perdida é igual a um pedido que falhou. O aplicativo não consegue distinguir os dois, então tentar de novo é o certo. Tornar isso seguro é trabalho do servidor.

## A solução

Uma operação é **idempotente** quando executá-la duas vezes tem o mesmo efeito que executá-la uma vez.

- O aplicativo cria uma chave para a compra e a envia em toda tentativa.
- O servidor guarda a chave antes de cobrar.
- Se a mesma chave volta, o servidor devolve o primeiro resultado e não cobra nada.

## Neste projeto

O AI-DLH registra uma aprovação na blockchain do mesmo jeito. Ele guarda a identidade da transação antes de enviá-la, então uma nova tentativa continua aquela transação em vez de criar outra.
`.trim(),
    quiz: [
      {
        question: 'Por que o aplicativo não sabe se o pagamento deu certo?',
        options: [
          'Pagamentos levam um dia inteiro',
          'Uma resposta perdida parece um pedido que falhou',
          'O servidor esconde os erros',
          'A pessoa tocou rápido demais',
        ],
        correctAnswer: 1,
        explanation: 'Nos dois casos, o aplicativo só vê que nenhuma resposta chegou.',
      },
      {
        question: 'O que torna uma operação idempotente?',
        options: [
          'Ela nunca falha',
          'Ela só roda uma vez por dia',
          'Ela fica mais rápida a cada vez',
          'Executar duas vezes tem o mesmo efeito que uma',
        ],
        correctAnswer: 3,
        explanation: 'Ela ainda pode falhar. O que importa é que repetir não muda mais nada.',
      },
      {
        question: 'Quando o servidor guarda a chave?',
        options: [
          'Antes de cobrar',
          'Depois do reembolso',
          'No fim do dia',
          'Só quando a cobrança falha',
        ],
        correctAnswer: 0,
        explanation: 'Se cobrasse primeiro e caísse em seguida, nada impediria a segunda cobrança.',
      },
      {
        question: 'A mesma chave chega de novo. O que acontece?',
        options: [
          'O cartão é cobrado outra vez',
          'O cliente é bloqueado',
          'O primeiro resultado é devolvido',
          'Uma nova chave é criada',
        ],
        correctAnswer: 2,
        explanation: 'A chave prova que o trabalho já foi feito, então o servidor repete a resposta.',
      },
    ],
  },
  {
    id: 2,
    title: 'Esperar mais antes de cada nova tentativa',
    topic: 'Backoff exponencial',
    level: 'beginner',
    locale: 'pt-BR',
    estimatedTime: 2,
    content: `
Um serviço fica lento. Mil aplicativos percebem e tentam de novo ao mesmo tempo. Agora ele tem o dobro do trabalho, e cai.

## O problema

Tentativas imediatas batem mais forte justamente quando o serviço está mais fraco.

## A solução

Com o **backoff exponencial**, cada espera é maior que a anterior: 1 segundo, depois 2, depois 4, depois 8. O serviço ganha espaço para se recuperar.

Dois detalhes fazem isso funcionar:

- **Jitter:** um pequeno atraso aleatório, para os aplicativos não voltarem todos juntos.
- **Um limite:** depois de algumas tentativas, pare e avise alguém.

## Nem todo erro merece nova tentativa

Um tempo esgotado pode passar. Um pedido inválido falha sempre, então repetir só aumenta a carga.

## Neste projeto

A fila da blockchain espera mais a cada falha e para depois de um número definido de tentativas. Uma transação que o contrato rejeitou nunca é repetida.
`.trim(),
    quiz: [
      {
        question: 'Por que tentar de novo na hora é perigoso?',
        options: [
          'Apaga dados',
          'Usa mais memória no aplicativo',
          'Aumenta a carga quando o serviço está mais fraco',
          'Sempre falha',
        ],
        correctAnswer: 2,
        explanation: 'O serviço lento recebe mais pedidos justamente quando aguenta menos.',
      },
      {
        question: 'O que o backoff exponencial muda?',
        options: [
          'A espera cresce a cada falha',
          'O pedido fica menor',
          'O servidor ganha mais memória',
          'A mensagem de erro fica maior',
        ],
        correctAnswer: 0,
        explanation: 'Esperas cada vez maiores dão tempo para o serviço se recuperar.',
      },
      {
        question: 'Para que serve o jitter?',
        options: [
          'Criptografar o pedido',
          'Evitar que os aplicativos voltem todos juntos',
          'Acelerar a primeira tentativa',
          'Contar as falhas',
        ],
        correctAnswer: 1,
        explanation: 'Sem ele, quem falhou junto também tentaria de novo junto.',
      },
      {
        question: 'Qual erro não vale a pena repetir?',
        options: [
          'Um tempo esgotado',
          'Uma conexão perdida',
          'Um servidor ocupado',
          'Um pedido inválido',
        ],
        correctAnswer: 3,
        explanation: 'Os outros três podem passar sozinhos. Um pedido inválido continua inválido.',
      },
    ],
  },
  {
    id: 3,
    title: 'Uma tarefa, um só processo',
    topic: 'Filas de tarefas',
    level: 'intermediate',
    locale: 'pt-BR',
    estimatedTime: 2,
    content: `
Dois processos olham a mesma fila. Os dois veem a tarefa 42 esperando. Os dois começam. O cliente recebe dois e-mails.

## O problema

"Conferir e depois pegar" são dois passos, e outro processo pode entrar no meio deles.

## A solução

Deixe o banco conferir e pegar em **um passo só**:

\`\`\`sql
UPDATE jobs SET status = 'running'
WHERE id = 42 AND status = 'waiting'
RETURNING id;
\`\`\`

Só uma atualização vence. O outro processo não recebe nenhuma linha e segue em frente.

## Quando um processo morre

Uma tarefa que roda por tempo demais volta para a fila. O primeiro processo ainda pode acordar depois, então cada posse ganha um **token** novo, e uma escrita com token antigo é recusada.

## Neste projeto

A fila da blockchain roda no Postgres e usa as duas ideias: uma atualização para pegar a tarefa e um token para cada posse.
`.trim(),
    quiz: [
      {
        question: 'Por que o cliente recebeu dois e-mails?',
        options: [
          'Os dois processos pegaram a mesma tarefa',
          'O servidor de e-mail estava lento',
          'A tarefa tinha dois endereços',
          'A fila estava vazia',
        ],
        correctAnswer: 0,
        explanation: 'Cada um conferiu antes de o outro marcar a tarefa como sua.',
      },
      {
        question: 'Como o UPDATE único ajuda?',
        options: [
          'Deixa a tarefa mais curta',
          'Envia o e-mail sozinho',
          'Apaga tarefas prontas',
          'Confere e pega em um passo só',
        ],
        correctAnswer: 3,
        explanation: 'Sem intervalo entre conferir e pegar, ninguém entra no meio.',
      },
      {
        question: 'O que o processo que perdeu recebe?',
        options: [
          'A mesma tarefa',
          'Nenhuma linha, e segue em frente',
          'Uma falha do banco',
          'O próximo token',
        ],
        correctAnswer: 1,
        explanation: 'A tarefa já não está esperando, então a atualização não encontra nada.',
      },
      {
        question: 'Para que serve o token?',
        options: [
          'Pagar o processo',
          'Ordenar a fila',
          'Recusar um processo que perdeu a tarefa',
          'Entrar no banco de dados',
        ],
        correctAnswer: 2,
        explanation: 'Quem acorda tarde ainda tem o token antigo, então a escrita é recusada.',
      },
    ],
  },
];
