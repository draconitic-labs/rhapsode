// The page hands every file to the reader itself (`files.js`), so nothing is read from a disk.
const none = () => { throw new Error('There is no disk here.'); };
export const readFileSync = none, writeFileSync = none, openSync = none, readSync = none, closeSync = none, writeSync = none, readdirSync = none, statSync = none, mkdirSync = none;
export const existsSync = () => false;
export const readFile = async () => none(), readdir = async () => [], stat = async () => none();
