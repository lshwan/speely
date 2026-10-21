// Static fixtures only; never imported or executed by the application.
// ruleid: speely.no-runtime-code
eval(input);

// ruleid: speely.no-runtime-code
new Function(input);

// ruleid: speely.no-raw-dom-html
node.innerHTML = input;

// ruleid: speely.no-raw-dom-html
node.insertAdjacentHTML('beforeend', input);

// ruleid: speely.no-react-raw-html
const unsafe = <div dangerouslySetInnerHTML={{ __html: input }} />;

// ruleid: speely.no-concatenated-sql
db.prepare('SELECT * FROM users WHERE id=' + input);

// ruleid: speely.no-disabled-tls
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// ruleid: speely.no-disabled-tls
const options = { rejectUnauthorized: false };

// ok: speely.no-runtime-code
JSON.parse(input);

// ok: speely.no-raw-dom-html
node.textContent = input;

// ok: speely.no-react-raw-html
const safe = <div>{input}</div>;

// ok: speely.no-concatenated-sql
db.prepare('SELECT * FROM users WHERE id=?').get(input);

// ok: speely.no-disabled-tls
const secureOptions = { rejectUnauthorized: true };
