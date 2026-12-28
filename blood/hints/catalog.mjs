// SQLGlot 30.41.0's dialect parsers and generators provide spellings. Their
// inherited expression classes also include internal nodes and other dialects'
// syntax, so availability is explicit. SQLFluff 4.6.1's dialect grammars
// distinguish table functions from expressions. Check observed calls against
// native function catalogs and vendor documentation before adding a spelling.
// No upstream checkout is needed to regenerate the completion index.
//
// A missing signature selects the canonical definition from functions.json.
// Otherwise arguments follow SQL call order, including non-comma separators.
// Identical entries are shared across dialects by the generator.
export const dialects = [
  'generic',
  'ansi',
  'athena',
  'bigquery',
  'clickhouse',
  'databricks',
  'db2',
  'doris',
  'dremio',
  'drill',
  'druid',
  'duckdb',
  'dune',
  'exasol',
  'fabric',
  'flink',
  'greenplum',
  'hive',
  'impala',
  'mariadb',
  'materialize',
  'mssql',
  'mysql',
  'oracle',
  'postgres',
  'presto',
  'redshift',
  'risingwave',
  'singlestore',
  'snowflake',
  'solr',
  'soql',
  'sparksql',
  'sqlite',
  'starrocks',
  'teradata',
  'trino',
  'vertica',
];

export function addDialectFunctions(add) {
  const standard = dialects.filter((d) => !['generic', 'soql', 'solr'].includes(d));
  const except = (excluded) => standard.filter((d) => !excluded.split(' ').includes(d)).join(' ');
  const sql = standard.join(' ');
  const pg = 'postgres greenplum materialize risingwave';
  const mysql = 'mysql mariadb doris starrocks singlestore';
  const trino = 'trino presto athena dune';
  const spark = 'sparksql databricks';
  const hadoop = spark + ' hive impala';
  const agg = (ds, names, args) => add(ds, names, args, 'aggregate');
  const table = (ds, names, args) => add(ds, names, args, 'table');
  const both = (ds, names, args) => add(ds, names, args, 'both');

  add(sql, 'ABS AVG DENSE_RANK LOWER MAX MIN RANK ROW_NUMBER SUM UPPER');
  agg(sql, 'COUNT', '(expression | *) → INTEGER');
  add(sql, 'COALESCE', '(value, ...)');
  add(sql, 'NULLIF', '(value, other)');
  add(sql, 'ROUND', '(value, [digits])');
  add(sql, 'FIRST_VALUE LAST_VALUE', '(value)');
  add(sql, 'LAG LEAD', '(value, [offset], [default])');
  add(sql, 'CAST', '(value AS type)');
  add(sql, 'TRIM', '(value)');
  add(except('clickhouse'), 'CURRENT_TIMESTAMP');
  add(except('clickhouse'), 'SUBSTRING', '(value, start, [length]) → TEXT');
  add(except('clickhouse mssql fabric'), 'CURRENT_DATE LENGTH');
  add(except('clickhouse oracle mssql fabric hive impala'), 'CURRENT_TIME');
  add(except('bigquery clickhouse sqlite'), 'CURRENT_USER');
  add(except('clickhouse sqlite mssql fabric'), 'STDDEV_POP STDDEV_SAMP');
  agg('mssql fabric', 'STDEV STDEVP VAR VARP', '(value)');
  add(except('clickhouse sqlite mssql fabric'), 'STDDEV VARIANCE');
  add(except('clickhouse mssql fabric'), 'NTH_VALUE');
  add(except('clickhouse'), 'CUME_DIST NTILE PERCENT_RANK');
  add(except('mssql fabric'), 'CEIL');
  add(sql, 'ACOS ASIN ATAN COS EXP FLOOR LOG SIN SQRT TAN');
  add(except('clickhouse'), 'CONCAT REPLACE');
  add(except('clickhouse mssql fabric'), 'ATAN2 LN');
  add(except('clickhouse mssql fabric sqlite'), 'EXTRACT', '(part FROM value)');
  add(except('sqlite clickhouse'), 'GREATEST LEAST');
  add(except('clickhouse'), 'POWER', '(base, exponent)');
  add(except('clickhouse'), 'LTRIM RTRIM', '(value, [characters])');
  add(except('mssql fabric'), 'SUBSTR', '(value, start, [length])');
  add(except('mssql fabric'), 'MOD', '(dividend, divisor)');
  add(except('bigquery oracle'), 'PI');
  add(except('clickhouse'), 'SIGN');
  add(except('sqlite'), 'ASCII');
  add(except('sqlite oracle ansi'), 'LEFT RIGHT REVERSE');
  add(except('mssql fabric sqlite clickhouse'), 'CHAR_LENGTH', '(value)');
  add(except('mssql fabric sqlite clickhouse'), 'POSITION', '(substring IN value)');
  add(except('sqlite mssql fabric clickhouse'), 'CORR COVAR_POP COVAR_SAMP');
  add(except('mssql fabric sqlite ansi clickhouse'), 'REGEXP_REPLACE');
  add(except('mssql fabric sqlite oracle db2 exasol teradata ansi'), 'REPEAT');
  add(except('mssql fabric ansi oracle teradata clickhouse'), 'CONCAT_WS');
  add(except('sqlite mssql fabric ansi clickhouse'), 'MD5');
  add(
    except(
      'clickhouse sqlite mssql fabric mysql mariadb doris starrocks singlestore bigquery hive impala flink'
    ),
    'PERCENTILE_CONT PERCENTILE_DISC'
  );
  add(
    pg +
      ' duckdb bigquery snowflake redshift oracle clickhouse ' +
      trino +
      ' ' +
      spark +
      ' db2 exasol vertica',
    'GROUPING'
  );
  add(
    pg + ' duckdb snowflake bigquery ' + trino + ' ' + spark + ' flink db2 starrocks doris',
    'ARRAY_AGG'
  );
  agg(pg + ' duckdb ' + trino + ' redshift', 'BOOL_AND BOOL_OR', '(condition) → BOOLEAN');
  agg(
    pg + ' duckdb bigquery mssql fabric sqlite ' + spark,
    'STRING_AGG',
    '(value, separator) → TEXT'
  );
  agg(
    'oracle redshift snowflake db2 exasol vertica flink trino ' + spark,
    'LISTAGG',
    '(value, [separator]) WITHIN GROUP (ORDER BY expression)'
  );
  agg(mysql + ' sqlite duckdb impala', 'GROUP_CONCAT', '(value, [separator])');
  add(
    pg + ' duckdb ' + mysql + ' bigquery ' + spark,
    'BIT_AND BIT_OR BIT_XOR',
    '(value)',
    'aggregate'
  );
  add(mysql + ' bigquery ' + spark, 'BIT_COUNT', '(value)');
  add(pg + ' duckdb ' + mysql + ' ' + trino + ' ' + spark + ' redshift impala', 'NOW');
  add(pg + ' duckdb ' + mysql + ' ' + trino + ' redshift clickhouse', 'VERSION', '()');
  add(pg + ' bigquery ' + trino + ' clickhouse', 'SHA256 SHA512', '(value)');
  add('duckdb', 'SHA256', '(value)');
  add(pg + ' duckdb sqlite bigquery snowflake db2 oracle vertica', 'OCTET_LENGTH', '(value)');
  add(
    pg + ' duckdb ' + trino + ' ' + spark + ' snowflake redshift vertica exasol',
    'DATE_TRUNC',
    '(unit, value) → T'
  );
  add(pg + ' duckdb redshift snowflake vertica', 'DATE_PART', '(unit, value)');
  add(pg + ' snowflake redshift oracle db2 exasol vertica', 'TO_CHAR TO_NUMBER');
  add(pg + ' oracle db2 exasol redshift vertica', 'TO_DATE TO_TIMESTAMP', '(value, format)');
  add('oracle ' + hadoop + ' snowflake redshift db2 exasol', 'ADD_MONTHS MONTHS_BETWEEN');
  add('snowflake redshift mssql fabric vertica', 'DATEADD', '(unit, amount, value)');
  add('snowflake redshift mssql fabric vertica', 'DATEDIFF', '(unit, start, end) → INTEGER');
  add('mssql fabric snowflake redshift databricks', 'GETDATE', '() → TIMESTAMP');
  add('snowflake redshift oracle duckdb db2 exasol vertica', 'MEDIAN');
  add(
    'mssql fabric duckdb snowflake redshift ' + trino + ' ' + spark + ' flink',
    'TRY_CAST',
    '(value AS type)'
  );
  add('duckdb snowflake ' + trino + ' ' + spark, 'COUNT_IF');
  add('duckdb snowflake bigquery ' + spark + ' mysql redshift', 'ANY_VALUE');
  add('duckdb snowflake ' + trino + ' ' + spark + ' redshift ' + pg, 'SPLIT_PART');
  add(
    'duckdb ' + trino + ' ' + spark + ' ' + mysql + ' sqlite bigquery flink',
    'IF',
    '(condition, true_value, false_value)'
  );
  add(mysql + ' sqlite bigquery duckdb ' + spark + ' flink', 'IFNULL', '(value, fallback)');
  add('oracle snowflake redshift ' + hadoop + ' mariadb', 'NVL', '(value, fallback)');
  add('oracle snowflake redshift ' + spark, 'NVL2', '(value, if_not_null, if_null)');
  add('oracle snowflake redshift ' + spark, 'DECODE', '(value, search, result, ..., [default])');
  add('oracle ' + mysql + ' sqlite duckdb bigquery ' + hadoop, 'INSTR', '(value, substring)');
  add(pg + ' duckdb sqlite', 'RANDOM', '()');
  add(pg + ' duckdb redshift', 'JSON_EXTRACT_PATH', '(json, path, ...)');
  add('duckdb bigquery ' + mysql + ' sqlite ' + trino, 'JSON_EXTRACT', '(json, path)');
  add(
    'duckdb bigquery ' + mysql + ' mssql fabric oracle ' + trino + ' flink db2',
    'JSON_VALUE',
    '(json, path)'
  );
  add('bigquery mssql fabric oracle ' + trino + ' flink db2 mariadb', 'JSON_QUERY', '(json, path)');
  add('bigquery duckdb snowflake ' + hadoop, 'TO_JSON', '(value)');
  add('bigquery ' + trino, 'JSON_EXTRACT_SCALAR');
  add('sqlite ' + mysql + ' duckdb bigquery oracle ' + pg, 'JSON_OBJECT JSON_ARRAY');
  add('sqlite ' + mysql + ' bigquery', 'JSON_REMOVE JSON_SET JSON_TYPE');
  add(
    'bigquery snowflake ' + pg + ' oracle',
    'REGEXP_SUBSTR',
    '(value, pattern, [start], [occurrence])'
  );
  add('bigquery snowflake ' + pg + ' oracle', 'REGEXP_INSTR');
  add('snowflake ' + trino + ' mysql oracle ' + pg + ' ' + spark, 'REGEXP_LIKE');
  add('bigquery duckdb ' + trino + ' ' + hadoop, 'REGEXP_EXTRACT REGEXP_EXTRACT_ALL');
  add('snowflake ' + pg + ' oracle redshift', 'REGEXP_COUNT');
  add('duckdb ' + trino + ' ' + hadoop + ' bigquery snowflake', 'SPLIT');
  add('duckdb ' + trino + ' ' + spark + ' snowflake bigquery', 'TYPEOF');
  add('duckdb ' + trino + ' ' + mysql + ' ' + hadoop + ' mssql fabric snowflake', 'DAY MONTH YEAR');
  add(
    'duckdb ' + trino + ' ' + mysql + ' ' + hadoop + ' snowflake',
    'HOUR MINUTE SECOND WEEK QUARTER'
  );
  add('duckdb ' + trino + ' ' + mysql + ' bigquery', 'FROM_BASE64 TO_BASE64', '(value)');
  add('duckdb ' + hadoop + ' ' + mysql + ' sqlite', 'HEX UNHEX');
  add('duckdb ' + trino + ' bigquery', 'FROM_HEX', '(value)');
  add('duckdb ' + trino + ' ' + hadoop + ' ' + mysql + ' bigquery sqlite', 'DATE', '(value)');
  add('bigquery ' + hadoop + ' ' + mysql + ' mssql fabric ' + trino, 'RAND', '()');
  add('bigquery ' + mysql + ' sqlite', 'TIME');
  add('bigquery ' + mysql + ' ' + hadoop, 'TIMESTAMP');
  add('duckdb bigquery', 'ARRAY_LENGTH', '(array)');
  add(pg, 'ARRAY_LENGTH', '(array, dimension)');
  add('duckdb ' + pg, 'MAKE_DATE', '(year, month, day) → DATE');
  add('duckdb ' + pg, 'MAKE_TIME', '(hour, minute, second)');
  add('duckdb ' + pg + ' ' + spark, 'MAKE_TIMESTAMP', '(year, month, day, hour, minute, second)');
  add('duckdb sqlite', 'PRINTF FORMAT', '(format, ...)');
  add(
    'duckdb sqlite',
    'ACOSH ASINH ATANH COSH SINH TANH CEILING DEGREES RADIANS LOG10 LOG2',
    '(value)'
  );
  add('duckdb sqlite', 'POW', '(base, exponent)');
  add('duckdb sqlite', 'JSON_ARRAY_LENGTH', '(json, [path])');
  add('duckdb sqlite', 'JSON_PRETTY', '(json)');
  add('duckdb', 'EDITDIST3', '(left, right)');
  add('duckdb ' + trino + ' ' + hadoop + ' ' + pg, 'CHR');
  add('duckdb bigquery ' + pg + ' ' + trino, 'ENDS_WITH STARTS_WITH');
  add('duckdb ' + spark + ' sqlite mssql fabric', 'UNICODE');
  add('snowflake databricks', 'IFF', '(condition, true_value, false_value)');
  add('snowflake ' + trino + ' ' + spark, 'APPROX_PERCENTILE', '(value, percentile)', 'aggregate');
  add('bigquery ' + pg + ' ' + spark, 'DIV', '(dividend, divisor)');
  add('snowflake ' + spark, 'ARRAY_SIZE', '(array)');
  add('snowflake', 'ARRAY_CONTAINS', '(value, array)');
  add(spark, 'ARRAY_CONTAINS', '(array, value)');
  add('snowflake redshift ' + spark, 'ARRAYS_OVERLAP', '(left, right)');
  add('oracle snowflake ' + hadoop, 'LAST_DAY NEXT_DAY');
  add('oracle snowflake ' + hadoop, 'TRUNC', '(value, [unit])');
  add('oracle snowflake ' + pg + ' redshift ' + hadoop, 'INITCAP');
  add('oracle snowflake ' + pg + ' db2 redshift vertica duckdb', 'TRANSLATE');
  add('oracle snowflake redshift', 'SYSDATE', '()');
  add('snowflake mssql fabric', 'SQUARE', '(value)');
  add('snowflake redshift', 'CONVERT_TIMEZONE');
  add('duckdb sqlite ' + mysql, 'JSON_VALID', '(json) → BOOLEAN');
  add('duckdb ' + pg, 'STRING_TO_ARRAY');
  add('duckdb ' + trino + ' ' + spark, 'ARRAY_SLICE ARRAY_SORT ARRAY_INTERSECT');
  add('duckdb redshift ' + trino + ' ' + spark, 'ARRAY_DISTINCT', '(array)');
  add('duckdb bigquery', 'ARRAY_CONCAT ARRAY_REVERSE');
  add('snowflake duckdb bigquery ' + pg, 'ARRAY_TO_STRING');
  add('snowflake duckdb', 'TO_TIMESTAMP', '(value)');
  add('duckdb ' + trino + ' ' + mysql + ' ' + spark, 'UUID', '()');
  both(pg + ' duckdb', 'UNNEST', '(array)');
  both(pg + ' duckdb', 'GENERATE_SERIES', '(start, stop, [step])');
  table('bigquery redshift ' + trino + ' flink', 'UNNEST', '(array)');
  table('mysql mariadb oracle db2 trino', 'JSON_TABLE', '(json, path COLUMNS (...))');

  add('bigquery snowflake sparksql databricks', 'LPAD RPAD', '(value, length, [padding])');
  add('bigquery snowflake sparksql databricks', 'SOUNDEX', '(value)');
  add('bigquery snowflake sparksql databricks', 'COSH SINH TANH ACOSH ASINH ATANH CBRT', '(value)');
  add('snowflake sparksql databricks', 'CONTAINS', '(value, substring)');
  add('snowflake sparksql databricks', 'ARRAYS_ZIP', '(array, ...)');
  add('snowflake sparksql databricks', 'ARRAY_COMPACT ARRAY_MAX ARRAY_MIN', '(array)');
  add('snowflake', 'ARRAY_DISTINCT', '(array)');
  add('snowflake sparksql databricks', 'ARRAY_EXCEPT', '(left, right)');
  add('snowflake sparksql databricks', 'ARRAY_APPEND ARRAY_PREPEND ARRAY_REMOVE', '(array, value)');
  add('snowflake sparksql databricks', 'ARRAY_INSERT', '(array, position, value)');
  add('snowflake sparksql databricks', 'SPACE', '(length)');
  add('snowflake sparksql databricks', 'BIT_LENGTH', '(value)');
  add('snowflake sparksql databricks', 'DEGREES RADIANS', '(value)');
  add('snowflake databricks', 'TIMESTAMPDIFF', '(unit, start, end)');
  add('snowflake sparksql databricks', 'DAYOFMONTH DAYOFWEEK DAYOFYEAR WEEKOFYEAR', '(date)');
  agg('snowflake sparksql databricks', 'KURTOSIS MODE', '(value)');
  agg(
    'snowflake sparksql databricks',
    'REGR_AVGX REGR_AVGY REGR_COUNT REGR_INTERCEPT REGR_R2 REGR_SLOPE REGR_SXX REGR_SXY REGR_SYY',
    '(y, x)'
  );
  add('bigquery snowflake', 'COLLATE', '(value, collation)');
  add('bigquery snowflake', 'UNICODE', '(value)');
  add('bigquery snowflake', 'COT', '(value)');
  agg(
    'bigquery snowflake postgres greenplum mysql mariadb trino presto athena dune sparksql databricks hive impala redshift teradata oracle singlestore',
    'VAR_POP VAR_SAMP',
    '(value)'
  );
  add('bigquery snowflake sparksql databricks mysql mariadb', 'SHA1', '(value)');

  // PostgreSQL and compatible catalogs.
  add(pg, 'DATE_BIN JUSTIFY_DAYS JUSTIFY_HOURS JUSTIFY_INTERVAL MAKE_INTERVAL JSON_STRIP_NULLS');
  add(pg + ' redshift', 'BTRIM', '(value, [characters])');
  add(pg, 'SHA384 TO_JSONB', '(value)');
  add(pg + ' duckdb', 'GEN_RANDOM_UUID', '()');
  add(pg, 'JSONB_BUILD_OBJECT JSON_BUILD_OBJECT', '(key, value, ...)');
  add(pg, 'JSONB_BUILD_ARRAY JSON_BUILD_ARRAY', '(value, ...)');
  add(pg, 'JSONB_EXTRACT_PATH JSONB_EXTRACT_PATH_TEXT JSON_EXTRACT_PATH_TEXT', '(json, path, ...)');
  agg(pg, 'JSON_AGG JSONB_AGG', '(value)');
  agg('postgres greenplum materialize', 'EVERY', '(condition)');
  table('risingwave', 'TUMBLE', '(table, timestamp, size)');
  table('risingwave', 'HOP', '(table, timestamp, slide, size)');
  agg(pg, 'JSON_OBJECT_AGG JSONB_OBJECT_AGG', '(key, value)');
  both(pg, 'JSONB_ARRAY_ELEMENTS JSON_ARRAY_ELEMENTS JSONB_EACH JSON_EACH', '(json)');
  both(pg, 'GENERATE_SUBSCRIPTS', '(array, dimension, [reverse])');
  both(pg, 'REGEXP_MATCHES', '(value, pattern, [flags])');
  add('postgres greenplum', 'SOUNDEX', '(value) · fuzzystrmatch extension');
  add('postgres greenplum', 'LEVENSHTEIN', '(source, target) · fuzzystrmatch extension');
  add(
    'postgres greenplum',
    'LEVENSHTEIN_LESS_EQUAL',
    '(source, target, max_distance) · fuzzystrmatch extension'
  );
  add('materialize', 'MZ_NOW', '()');
  add('greenplum', 'PG_GET_TABLE_DISTRIBUTEDBY', '(table_oid)');

  add('redshift', 'SPLIT_TO_ARRAY', '(value, [delimiter])');
  add('redshift', 'ARRAY_CONTAINS ARRAY_POSITIONS', '(array, value, [null_match])');
  add('redshift', 'ARRAY_CONCAT', '(left, right)');
  add('redshift', 'REGEXP_SUBSTR', '(value, pattern, [start], [occurrence], [parameters])');
  add(
    'redshift',
    'REGEXP_INSTR',
    '(value, pattern, [start], [occurrence], [option], [parameters])'
  );
  // Redshift's SQLGlot parser inherits PostgreSQL's SHA256, SHA384 and
  // SHA512 names. Redshift documents a single two-argument SHA2 instead.
  add('redshift', 'SHA2', '(value, bits)');
  add('redshift', 'SHA SHA1 FUNC_SHA1 CHECKSUM FARMFINGERPRINT64', '(value)');
  add('redshift', 'FNV_HASH MURMUR3_32_HASH', '(value, [seed])');
  add('redshift', 'LAST_DAY DATE_PART_YEAR', '(date)');
  add('redshift', 'NEXT_DAY', '(date, day)');
  add('redshift', 'TRUNC', '(value, [precision])');
  add('redshift', 'RANDOM TIMEOFDAY', '()');
  add('redshift duckdb', 'STRPOS', '(value, substring)');
  add('redshift', 'STRTOL', '(value, base)');
  add('redshift', 'JSON_EXTRACT_PATH_TEXT', '(json, path, ..., [null_if_invalid])');
  add(
    'redshift',
    'CAN_JSON_PARSE JSON_PARSE JSON_SERIALIZE JSON_SERIALIZE_TO_VARBYTE TEXTLEN',
    '(value)'
  );
  add('redshift', 'OBJECT', '([key, value], ...)');
  add('redshift', 'OBJECT_TRANSFORM', '(object [KEEP path, ...] [SET path, value, ...])');
  add('redshift', 'GET_NUMBER_ATTRIBUTES LOWER_ATTRIBUTE_NAMES UPPER_ATTRIBUTE_NAMES', '(object)');
  add('redshift', 'CONVERT', '(type, expression)');
  agg('redshift', 'BIT_AND BIT_OR EVERY', '(value)');

  add('postgres greenplum', 'AGE', '([end,] start)');
  add('postgres greenplum', 'ARRAY', '(subquery)');
  add('postgres greenplum', 'ARRAY_CAT', '(left, right)');
  add('postgres greenplum', 'ARRAY_REMOVE ARRAY_APPEND', '(array, value)');
  add('postgres greenplum', 'ARRAY_PREPEND', '(value, array)');
  add('postgres greenplum', 'ARRAY_DIMS CARDINALITY', '(array)');
  add(
    'postgres greenplum',
    'INT4RANGE INT8RANGE NUMRANGE DATERANGE TSRANGE TSTZRANGE',
    '(lower, upper, [bounds])'
  );
  add('postgres greenplum', 'FORMAT', '(format, ...)');
  add('postgres greenplum', 'LPAD RPAD', '(value, length, [fill])');
  add('postgres greenplum', 'STRPOS', '(value, substring)');
  add('postgres greenplum', 'ENCODE DECODE', '(value, format)');
  add('postgres greenplum', 'CONVERT_TO CONVERT_FROM', '(value, encoding)');
  add('postgres greenplum', 'TO_HEX CHARACTER_LENGTH PG_TYPEOF XMLCOMMENT', '(value)');
  // XMLATTRIBUTES and XMLNAMESPACES are clauses of a parent constructor.
  // They are offered at the argument site, never as standalone calls.
  add('postgres oracle', 'XMLCONCAT', '(xml, ...)');
  agg('postgres oracle', 'XMLAGG', '(xml [ORDER BY expression, ...])');
  add('postgres', 'XMLELEMENT', '(NAME name [, XMLATTRIBUTES(...)] [, content, ...])');
  add('postgres', 'XMLFOREST', '(value [AS name], ...)');
  add('postgres', 'XMLPI', '(NAME name [, content])');
  add(
    'postgres',
    'XMLROOT',
    '(xml, VERSION {text | NO VALUE} [, STANDALONE {YES | NO | NO VALUE}])'
  );
  add('postgres', 'XMLPARSE', '({DOCUMENT | CONTENT} text [{PRESERVE | STRIP} WHITESPACE])');
  add('postgres', 'XMLSERIALIZE', '({DOCUMENT | CONTENT} xml AS type [[NO] INDENT])');
  add('postgres', 'XMLEXISTS', '(path PASSING [BY REF | BY VALUE] xml [BY REF | BY VALUE])');
  add('postgres', 'XMLTEXT', '(text)');
  add(
    'postgres',
    'XML_IS_WELL_FORMED XML_IS_WELL_FORMED_DOCUMENT XML_IS_WELL_FORMED_CONTENT',
    '(text) → BOOLEAN'
  );
  add('postgres', 'XPATH XPATH_EXISTS', '(path, xml, [namespaces])');
  table('postgres', 'XMLTABLE', '([XMLNAMESPACES(...),] path PASSING xml COLUMNS columns)');
  add('oracle', 'XMLCOMMENT', '(value)');
  add(
    'oracle',
    'XMLELEMENT',
    '({[NAME] name | EVALNAME expr} [, XMLATTRIBUTES(...)] [, value, ...])'
  );
  add('oracle', 'XMLFOREST', '(value [AS {name | EVALNAME expr}], ...)');
  add('oracle', 'XMLPI', '({[NAME] name | EVALNAME expr} [, content])');
  add('oracle', 'XMLPARSE', '({DOCUMENT | CONTENT} text [WELLFORMED])');
  add('oracle', 'XMLSERIALIZE', '({DOCUMENT | CONTENT} xml [AS type] [[NO] INDENT])');
  add('oracle', 'XMLEXISTS', '(query [PASSING [BY VALUE] value [AS name], ...])');
  table('oracle', 'XMLTABLE', '([XMLNAMESPACES(...),] query [PASSING value] [COLUMNS columns])');
  add('postgres greenplum', 'TRUNC', '(value, [digits])');
  add('postgres greenplum', 'GET_BIT', '(value, offset)');
  add('postgres greenplum', 'WIDTH_BUCKET', '(value, low, high, count)');
  add(
    'postgres greenplum',
    'TO_TSVECTOR TO_TSQUERY PLAINTO_TSQUERY PHRASETO_TSQUERY',
    '([config,] text)'
  );
  add('postgres greenplum', 'NEXTVAL CURRVAL', '(sequence)');
  add('postgres greenplum', 'CURRENT_SCHEMA SESSION_USER LOCALTIME LOCALTIMESTAMP', '()');
  add('postgres greenplum', 'SLOPE BOX', '(point1, point2)');
  add('postgres greenplum', 'ROW', '(value, ...)');
  agg('postgres greenplum', 'MODE', '() WITHIN GROUP (ORDER BY value)');
  agg(
    'postgres greenplum',
    'REGR_AVGX REGR_AVGY REGR_COUNT REGR_INTERCEPT REGR_R2 REGR_SLOPE REGR_SXX REGR_SXY REGR_SYY',
    '(y, x)'
  );
  both('postgres greenplum', 'JSONB_EACH_TEXT JSON_EACH_TEXT', '(json)');
  table(
    'postgres greenplum',
    'JSONB_TO_RECORDSET JSON_TO_RECORDSET JSONB_TO_RECORD JSON_TO_RECORD',
    '(json)'
  );
  add('postgres', 'JSON_EXISTS', '(json, path)');
  add('postgres', 'JSON_SERIALIZE', '(json [RETURNING type])');
  add('postgres', 'JSONB_CONTAINS', '(left, right)');
  add('postgres', 'DATE_ADD DATE_SUBTRACT', '(timestamp, interval, [time_zone])');
  add('postgres', 'LOG10 CBRT COSH SINH TANH ACOSH ASINH ATANH', '(value)');
  add('postgres', 'WEBSEARCH_TO_TSQUERY', '([config,] text)');
  agg('postgres', 'ANY_VALUE', '(value)');
  add('materialize', 'CONVERT_FROM', '(value, encoding)');

  // GoogleSQL. Temporal part and interval arguments follow their operands.
  add('bigquery', 'AI.EMBED', '(content, [options])');
  add('bigquery', 'AI.GENERATE AI.GENERATE_BOOL', '(prompt, [options])');
  add('bigquery', 'AI.SIMILARITY', '(left, right, [options])');
  add('bigquery', 'NET.HOST NET.PUBLIC_SUFFIX NET.REG_DOMAIN', '(url)');
  add(
    'bigquery',
    'NET.IP_FROM_STRING NET.SAFE_IP_FROM_STRING NET.IP_TO_STRING NET.IPV4_FROM_INT64 NET.IPV4_TO_INT64',
    '(address)'
  );
  add('bigquery', 'NET.IP_TRUNC', '(address, prefix_length)');
  add('bigquery', 'NET.IP_NET_MASK', '(byte_length, prefix_length)');
  add('bigquery', 'HLL_COUNT.EXTRACT', '(sketch)');
  agg('bigquery', 'HLL_COUNT.INIT', '(value, [precision])');
  agg('bigquery', 'HLL_COUNT.MERGE HLL_COUNT.MERGE_PARTIAL', '(sketch)');
  // ML preprocessing operates on the training rows. Analytic transforms
  // require an empty OVER clause, including inside CREATE MODEL.
  add('bigquery', 'ML.FEATURE_CROSS ML.POLYNOMIAL_EXPAND', '(struct_features, [degree])');
  add('bigquery', 'ML.DISTANCE', '(vector1, vector2, [type])');
  add('bigquery', 'ML.BUCKETIZE', '(value, split_points, [exclude_boundaries], [output_format])');
  add('bigquery', 'ML.NORMALIZER', '(array, [p])');
  add('bigquery', 'ML.BAG_OF_WORDS ML.TF_IDF', '(tokens, [top_k], [frequency_threshold]) OVER()');
  add('bigquery', 'ML.LABEL_ENCODER', '(value, [top_k], [frequency_threshold]) OVER()');
  add('bigquery', 'ML.MULTI_HOT_ENCODER', '(array, [top_k], [frequency_threshold]) OVER()');
  add('bigquery', 'ML.ONE_HOT_ENCODER', '(value, [drop], [top_k], [frequency_threshold]) OVER()');
  add('bigquery', 'ML.IMPUTER', '(value, strategy) OVER()');
  add('bigquery', 'ML.MAX_ABS_SCALER ML.MIN_MAX_SCALER ML.STANDARD_SCALER', '(value) OVER()');
  add('bigquery', 'ML.QUANTILE_BUCKETIZE', '(value, num_buckets, [output_format]) OVER()');
  add(
    'bigquery',
    'ML.ROBUST_SCALER',
    '(value, [quantile_range], [with_median], [with_quantile_range]) OVER()'
  );
  table('bigquery', 'ML.FEATURE_INFO ML.TRAINING_INFO ML.TRIAL_INFO', '(MODEL model)');
  table('bigquery', 'ML.GLOBAL_EXPLAIN ML.CENTROIDS ML.WEIGHTS', '(MODEL model, [options])');
  table('bigquery', 'ML.TRANSFORM', '(MODEL model, TABLE input)');
  table('bigquery', 'ML.PREDICT ML.EXPLAIN_PREDICT', '(MODEL model, TABLE input, [options])');
  table('bigquery', 'ML.EVALUATE ML.RECOMMEND', '(MODEL model, [TABLE input], [options])');
  table('bigquery', 'ML.ROC_CURVE', '(MODEL model, TABLE input, [thresholds], [options])');
  table('bigquery', 'ML.DETECT_ANOMALIES ML.FORECAST', '(MODEL model, [options], [TABLE input])');
  table(
    'bigquery',
    'AI.GENERATE_TEXT AI.GENERATE_TABLE ML.GENERATE_TEXT ML.GENERATE_EMBEDDING',
    '(MODEL model, TABLE input, [options])'
  );
  add('bigquery', 'SAFE_ADD SAFE_DIVIDE SAFE_MULTIPLY SAFE_SUBTRACT', '(left, right)');
  add('bigquery', 'SAFE_NEGATE SAFE_CONVERT_BYTES_TO_STRING', '(value)');
  add('bigquery', 'SAFE_CAST', '(value AS type)');
  add('bigquery', 'LOGICAL_AND LOGICAL_OR APPROX_QUANTILES APPROX_TOP_SUM ARRAY_CONCAT_AGG');
  agg('bigquery', 'COUNTIF', '(condition) → INTEGER');
  agg('bigquery', 'APPROX_COUNT_DISTINCT', '(value) → INTEGER');
  agg('bigquery', 'APPROX_TOP_COUNT', '(value, count)');
  add('bigquery', 'FARM_FINGERPRINT INT64 FLOAT64 LAX_BOOL LAX_FLOAT64 LAX_INT64 LAX_STRING');
  add(
    'bigquery',
    'GENERATE_DATE_ARRAY GENERATE_TIMESTAMP_ARRAY CURRENT_DATETIME DATETIME PARSE_JSON PARSE_NUMERIC PARSE_BIGNUMERIC UNIX_DATE DATE_FROM_UNIX_DATE'
  );
  add(
    'bigquery',
    'BYTE_LENGTH CODE_POINTS_TO_BYTES CODE_POINTS_TO_STRING NORMALIZE TO_CODE_POINTS RANGE_BUCKET'
  );
  add('bigquery', 'GENERATE_ARRAY', '(start, end, [step])');
  add(
    'bigquery',
    'BOOL TO_JSON_STRING TIMESTAMP_MICROS TIMESTAMP_MILLIS TIMESTAMP_SECONDS UNIX_MICROS UNIX_MILLIS UNIX_SECONDS',
    '(value)'
  );
  add(
    'bigquery',
    'JSON_QUERY_ARRAY JSON_VALUE_ARRAY JSON_EXTRACT_ARRAY JSON_EXTRACT_STRING_ARRAY',
    '(json, [path])'
  );
  add('bigquery', 'CONTAINS_SUBSTR', '(value, substring) → BOOLEAN');
  add('bigquery', 'EDIT_DISTANCE', '(left, right, [max_distance])');
  add('bigquery', 'NORMALIZE_AND_CASEFOLD', '(value, [mode])');
  add('bigquery', 'REGEXP_CONTAINS', '(value, pattern) → BOOLEAN');
  for (const type of ['DATE', 'TIME', 'DATETIME', 'TIMESTAMP']) {
    const zone = type === 'TIMESTAMP' ? ', [time_zone]' : '';
    add('bigquery', 'FORMAT_' + type, '(format, value' + zone + ') → TEXT');
    add('bigquery', 'PARSE_' + type, '(format, text' + zone + ') → ' + type);
    add('bigquery', type + '_TRUNC', '(value, part' + zone + ') → ' + type);
    add('bigquery', type + '_DIFF', '(end, start, part) → INTEGER');
    add('bigquery', type + '_ADD ' + type + '_SUB', '(value, INTERVAL amount part) → ' + type);
  }

  add('bigquery', 'STRUCT', '([value [AS field], ...])');
  add('bigquery', 'LAST_DAY', '(date, [date_part])');
  add('bigquery', 'STRING', '(value, [time_zone])');
  add('bigquery', 'FORMAT', '(format, ...)');
  add(
    'bigquery',
    'SEARCH',
    '(data, query, [json_scope => scope], [analyzer => name], [analyzer_options => options])'
  );
  add('bigquery', 'JSON_KEYS', '(json, [max_depth], [mode => mode])');
  add(
    'bigquery',
    'JSON_STRIP_NULLS',
    '(json, [path], [include_arrays => flag], [remove_empty => flag])'
  );
  add('bigquery', 'JSON_ARRAY_APPEND', '(json, path, value, ..., [append_each_element => flag])');
  add('bigquery', 'JSON_ARRAY_INSERT', '(json, path, value, ..., [insert_each_element => flag])');
  add('bigquery', 'GENERATE_UUID SESSION_USER', '()');
  add('bigquery', 'RANGE', '(lower_bound, upper_bound)');
  add('bigquery', 'ARRAY_FIRST ARRAY_LAST', '(array)');
  add('bigquery', 'ARRAY_SLICE', '(array, start_offset, end_offset)');
  add('bigquery', 'IS_NAN IS_INF', '(value) → BOOLEAN');
  add('bigquery', 'STRPOS', '(value, substring)');
  add('bigquery', 'FROM_BASE32 TO_BASE32 TO_HEX LOG10 COTH CSC CSCH SEC SECH', '(value)');
  add('bigquery', 'JUSTIFY_DAYS JUSTIFY_HOURS JUSTIFY_INTERVAL', '(interval)');
  add('bigquery', 'TRUNC', '(value, [digits])');
  add('bigquery', 'COSINE_DISTANCE EUCLIDEAN_DISTANCE', '(vector1, vector2)');
  add('bigquery', 'ST_GEOGFROMGEOJSON', '(geojson, [make_valid => flag])');
  add(
    'bigquery',
    'PERCENTILE_CONT PERCENTILE_DISC',
    '(value, percentile [RESPECT NULLS | IGNORE NULLS]) OVER (...)'
  );

  // DuckDB's list and relation functions have distinct insertion sites.
  add('duckdb', 'COLUMNS STRUCT_EXTRACT FIRST LAST');
  agg(
    'duckdb',
    'LIST MODE COUNTIF APPROX_COUNT_DISTINCT KURTOSIS SKEWNESS VAR_POP VAR_SAMP',
    '(value)'
  );
  agg('duckdb', 'APPROX_QUANTILE', '(value, quantile)');
  agg('duckdb', 'APPROX_TOP_K', '(value, count)');
  agg('duckdb', 'LISTAGG', '(value, [separator])');
  agg('duckdb', 'ARG_MAX ARG_MIN ARGMAX ARGMIN MAX_BY MIN_BY', '(arg, value, [count])');
  agg(
    'duckdb',
    'REGR_AVGX REGR_AVGY REGR_COUNT REGR_INTERCEPT REGR_R2 REGR_SLOPE REGR_SXX REGR_SXY REGR_SYY',
    '(y, x)'
  );
  add('duckdb', 'DATE_DIFF DATEDIFF', '(part, start, end) → INTEGER');
  add('duckdb', 'DATE_ADD', '(value, interval)');
  add('duckdb', 'DATETRUNC', '(unit, value)');
  add('duckdb', 'TIME_BUCKET', '(width, value, [offset])');
  add('duckdb', 'STRFTIME STRPTIME', '(value, format)');
  add(
    'duckdb',
    'EPOCH EPOCH_MS WEEKDAY JSON LIST_DISTINCT LIST_MAX LIST_MIN LIST_REVERSE_SORT LIST_SORT ARRAY_REVERSE_SORT',
    '(value)'
  );
  add(
    'duckdb',
    'TODAY GET_CURRENT_TIME CURRENT_LOCALTIMESTAMP CURRENT_CATALOG CURRENT_DATABASE CURRENT_ROLE CURRENT_SCHEMA SESSION_USER',
    '()'
  );
  add('duckdb', 'CURRENT_SCHEMAS', '(include_implicit)');
  add(
    'duckdb',
    'DAYNAME DAYOFMONTH DAYOFWEEK DAYOFYEAR ISODOW LAST_DAY MONTHNAME WEEKOFYEAR TO_DAYS',
    '(date)'
  );
  add('duckdb', 'CBRT COT FACTORIAL ISINF ISNAN BIT_COUNT BIT_LENGTH', '(value)');
  add('duckdb', 'TRUNC', '(value, [digits])');
  add('duckdb', 'CHARACTER_LENGTH LCASE LEN UCASE SHA1 ENCODE DECODE TO_BINARY TO_HEX', '(value)');
  add('duckdb', 'LEVENSHTEIN XOR', '(left, right)');
  add('duckdb', 'GET_BIT', '(bits, index)');
  add('duckdb', 'LPAD RPAD', '(value, length, padding)');
  add('duckdb', 'OVERLAY', '(value, replacement, start, [length])');
  add('duckdb', 'CONTAINS', '(value, substring)');
  add(
    'duckdb',
    'LIST_CONTAINS LIST_HAS LIST_APPEND ARRAY_APPEND ARRAY_CONTAINS ARRAY_HAS ARRAY_POSITION',
    '(list, value)'
  );
  add(
    'duckdb',
    'LIST_HAS_ANY LIST_HAS_ALL LIST_INTERSECT LIST_CONCAT LIST_DISTANCE LIST_COSINE_DISTANCE ARRAY_HAS_ALL ARRAY_HAS_ANY ARRAY_CAT',
    '(list, other)'
  );
  add('duckdb', 'LIST_PREPEND ARRAY_PREPEND', '(value, list)');
  add(
    'duckdb',
    'LIST_FILTER LIST_TRANSFORM ARRAY_FILTER ARRAY_TRANSFORM FILTER APPLY',
    '(list, lambda x: expression)'
  );
  add('duckdb', 'LIST_REDUCE ARRAY_REDUCE REDUCE', '(list, lambda x, y: expression, [initial])');
  add('duckdb', 'FLATTEN MAP_FROM_ENTRIES', '(list)');
  add('duckdb', 'MAP', '(keys, values)');
  add('duckdb', 'MAP_KEYS MAP_VALUES CARDINALITY', '(map)');
  add('duckdb', 'LIST_SLICE', '(list, begin, end, [step])');
  add('duckdb', 'LIST_VALUE', '(value, ...)');
  add('duckdb', 'STRUCT_PACK', '(name := value, ...)');
  add('duckdb', 'JSON_EXTRACT_STRING JSON_EXTRACT_PATH_TEXT JSON_REMOVE', '(json, path)');
  add('duckdb', 'JSON_KEYS JSON_TYPE', '(json, [path])');
  add('duckdb', 'JSON_STRIP_NULLS', '(json)');
  add('duckdb', 'JSON_SET', '(json, path, value)');
  add('duckdb', 'FROM_JSON', '(json, structure)');
  add(
    'duckdb',
    'STRING_SPLIT STR_SPLIT STRING_SPLIT_REGEX STR_SPLIT_REGEX REGEXP_MATCHES REGEXP_FULL_MATCH',
    '(value, pattern)'
  );
  add('duckdb', 'JARO_WINKLER_SIMILARITY', '(left, right, [score_cutoff])');
  agg('duckdb', 'ARG_MAX_NULL ARG_MIN_NULL', '(arg, value)');
  agg('duckdb', 'QUANTILE_CONT QUANTILE_DISC QUANTILE', '(value, quantile)');
  both('duckdb', 'RANGE', '(start, stop, [step])');
  table(
    'duckdb',
    'READ_CSV READ_CSV_AUTO READ_JSON READ_JSON_AUTO READ_PARQUET PARQUET_SCAN GLOB',
    '(path, [options])'
  );

  add('duckdb', 'ARRAY', '(subquery)');
  add('duckdb', 'ROW HASH', '(value, ...)');
  add('duckdb', 'TRY', '(expression)');
  add('duckdb', 'ERROR', '(message)');
  add('duckdb', 'ARRAY_EXTRACT', '(array, index)');
  add('duckdb', 'LIST_SUM LIST_COUNT', '(list)');
  add('duckdb', 'LIST_APPLY', '(list, lambda)');
  add('duckdb', 'LIST_ZIP', '(list, ..., [truncate])');
  add('duckdb', 'ARRAY_DISTANCE ARRAY_COSINE_SIMILARITY', '(left, right)');
  add('duckdb', 'STRUCT_INSERT', '(struct, name := value, ...)');
  add('duckdb', 'MAP_CONCAT', '(map, ...)');
  add('duckdb', 'MAP_ENTRIES', '(map)');
  add('duckdb', 'UNION_VALUE', '(name := value)');
  add('duckdb', 'REGEXP_SPLIT_TO_ARRAY', '(value, pattern, [options])');
  add('duckdb', 'TRY_STRPTIME', '(value, format)');
  add('duckdb', 'EPOCH_US EPOCH_NS', '(timestamp)');
  add('duckdb', 'MAKE_TIMESTAMP_NS', '(nanoseconds)');
  add('duckdb', 'TO_MONTHS', '(months)');
  add('duckdb', 'DATE_SUB DATESUB', '(part, start, end)');
  add('duckdb', 'ROUND_EVEN', '(value, precision)');
  add('duckdb', 'UUIDV7', '()');
  add('duckdb', 'JSON_EXISTS', '(json, path)');
  add('duckdb', 'GENERATE_SUBSCRIPTS', '(array, dimension)');
  agg('duckdb', 'JSON_GROUP_OBJECT', '(key, value)');
  agg('duckdb', 'GROUPING_ID', '(expression, ...)');
  table(
    'duckdb',
    'DUCKDB_FUNCTIONS DUCKDB_TABLES DUCKDB_VIEWS DUCKDB_COLUMNS DUCKDB_DATABASES DUCKDB_SCHEMAS DUCKDB_SETTINGS',
    '()'
  );
  table('duckdb', 'PRAGMA_TABLE_INFO PRAGMA_STORAGE_INFO', '(table_name)');

  // SQLite.
  add('sqlite', 'EDITDIST3', '(pattern, word, [language_id]) · spellfix1 extension');
  add('sqlite', 'DATETIME JULIANDAY UNIXEPOCH', '(time_value, [modifier], ...)');
  add('sqlite', 'STRFTIME', '(format, time_value, [modifier], ...)');
  add('sqlite', 'SQLITE_VERSION SQLITE_SOURCE_ID LAST_INSERT_ROWID CHANGES TOTAL_CHANGES', '()');
  add('sqlite', 'TIMEDIFF', '(end, start)');
  add('sqlite', 'TRUNC LIKELY UNLIKELY UNISTR UNISTR_QUOTE', '(value)');
  add('sqlite', 'LIKELIHOOD', '(condition, probability)');
  add('sqlite', 'IIF', '(condition, true_value, [false_value])');
  add('sqlite', 'LIKE', '(pattern, value, [escape])');
  add('sqlite', 'GLOB', '(pattern, value)');
  add('sqlite', 'CHAR', '(codepoint, ...)');
  add('sqlite', 'RANDOMBLOB ZEROBLOB', '(size)');
  add('sqlite', 'TYPEOF QUOTE JSON JSONB JSON_QUOTE JSON_ERROR_POSITION', '(value)');
  add('sqlite', 'JSONB_ARRAY', '(value, ...)');
  add('sqlite', 'JSONB_OBJECT', '(key, value, ...)');
  add('sqlite', 'JSONB_EXTRACT JSONB_REMOVE', '(json, path, ...)');
  add(
    'sqlite',
    'JSON_INSERT JSON_REPLACE JSONB_INSERT JSONB_REPLACE JSONB_SET',
    '(json, path, value, ...)'
  );
  add('sqlite', 'JSON_PATCH JSONB_PATCH', '(json, patch)');
  agg('sqlite', 'JSON_GROUP_ARRAY JSONB_GROUP_ARRAY TOTAL', '(value)');
  agg('sqlite', 'JSON_GROUP_OBJECT JSONB_GROUP_OBJECT', '(key, value)');
  table('sqlite duckdb', 'JSON_EACH JSON_TREE', '(json, [path])');

  table('sqlite', 'GENERATE_SERIES', '(start, [stop], [step]) · series extension');

  // MySQL and its relatives.
  add(mysql, 'CONVERT_TZ', '(datetime, source_tz, target_tz)');
  add(mysql, 'CURDATE CURTIME DATABASE SCHEMA', '()');
  add(mysql, 'DATE_FORMAT', '(value, format)');
  add(mysql, 'FROM_UNIXTIME', '(timestamp, [format])');
  add(mysql, 'UNIX_TIMESTAMP', '([datetime])');
  add(mysql, 'DATE_ADD DATE_SUB ADDDATE SUBDATE', '(value, INTERVAL amount unit)');
  add(mysql, 'DATEDIFF', '(end, start) → INTEGER');
  add(mysql, 'TIMESTAMPADD', '(unit, amount, value)');
  add(mysql, 'TIMESTAMPDIFF', '(unit, start, end)');
  add(mysql, 'MAKETIME', '(hour, minute, second)');
  add(mysql, 'ISNULL JSON_UNQUOTE', '(value)');
  add(mysql, 'STR_TO_DATE UTC_DATE UTC_TIME UTC_TIMESTAMP SUBSTRING_INDEX');
  agg(mysql, 'STD JSON_ARRAYAGG', '(value)');
  agg(mysql, 'JSON_OBJECTAGG', '(key, value)');
  add('mariadb', 'JSON_DETAILED JSON_COMPACT JSON_LOOSE', '(json)');
  add('doris starrocks', 'GET_JSON_STRING', '(json, path)');
  add('doris starrocks', 'REGEXP', '(value, pattern)');
  add('doris', 'DATE_TRUNC', '(value, unit) → T');
  add('starrocks', 'DATE_TRUNC', '(unit, value) → T');
  add('starrocks', 'DATE_DIFF', '(unit, end, start) → INTEGER');
  add('starrocks', 'TIME_SLICE', '(value, INTERVAL amount unit, [boundary])');
  table('starrocks', 'TABLE', '(table_function)');
  table('starrocks', 'GENERATE_SERIES', '(start, stop, [step])');
  table('starrocks', 'UNNEST', '(array, ...)');
  add('doris starrocks', 'ARRAY_FLATTEN TO_DATE', '(value)');
  add('doris starrocks', 'MONTHS_ADD', '(value, months)');
  add('doris starrocks', 'L2_DISTANCE', '(left, right)');
  agg('doris starrocks', 'BITMAP_UNION HLL_UNION COLLECT_SET', '(value)');
  add('starrocks', 'BITMAP_HASH', '(value)');
  add('doris', 'NAMED_STRUCT', '(name, value, ...)');
  agg('doris', 'PERCENTILE', '(value, percentile)');

  add('singlestore', 'MICROSECOND WEEKDAY JSON_PRETTY', '(value)');
  add('singlestore', 'TO_DATE TO_TIMESTAMP TIME_FORMAT TO_CHAR', '(value, format)');
  add('singlestore', 'TIME_BUCKET', '(interval, value, [origin])');
  add('singlestore', 'REGEXP_MATCH', '(value, pattern, [flags])');
  add('singlestore', 'JSON_BUILD_OBJECT', '(key, value, ...)');
  add('singlestore', 'JSON_BUILD_ARRAY', '(value, ...)');
  add(
    'singlestore',
    'JSON_ARRAY_CONTAINS_DOUBLE JSON_ARRAY_CONTAINS_JSON JSON_ARRAY_CONTAINS_STRING',
    '(value, array)'
  );
  for (const kind of ['JSON', 'BSON']) {
    for (const result of [kind, 'DOUBLE', 'STRING', 'BIGINT']) {
      add('singlestore', kind + '_EXTRACT_' + result, '(document, key, ...)');
    }
  }
  agg('singlestore', 'JSON_AGG APPROX_COUNT_DISTINCT', '(value)');
  agg('singlestore', 'APPROX_PERCENTILE', '(value, percentile, [error_tolerance])');

  add(mysql, 'DAYOFWEEK DAYOFMONTH DAYOFYEAR WEEKOFYEAR LAST_DAY MONTHNAME', '(date)');
  add(mysql, 'LOCATE', '(substring, value, [start])');
  add(mysql, 'LPAD RPAD', '(value, length, padding)');
  add(mysql, 'FIND_IN_SET', '(value, list)');
  add(mysql, 'LOG2 LOG10 DEGREES RADIANS', '(value)');
  add(mysql, 'TRUNCATE', '(value, digits)');
  add(mysql, 'JSON_KEYS', '(json, [path])');
  add(
    'mysql mariadb singlestore',
    'CHARSET COLLATION SOUNDEX UCASE LCASE CHARACTER_LENGTH ORD COT',
    '(value)'
  );
  add('mysql mariadb singlestore', 'ELT', '(index, value, ...)');
  add('mysql mariadb singlestore', 'INSERT', '(value, position, length, replacement)');
  add('mysql mariadb singlestore', 'LOCALTIME LOCALTIMESTAMP', '([precision])');
  add('mysql mariadb singlestore', 'ROW', '(value, ...)');
  add('mysql mariadb', 'SESSION_USER CURRENT_ROLE', '()');
  add('mysql mariadb', 'LAST_INSERT_ID', '([value])');
  add('mysql mariadb', 'COMPRESS UNCOMPRESS UNCOMPRESSED_LENGTH', '(value)');
  add('mysql mariadb', 'FORMAT', '(value, decimals, [locale])');
  add('mysql mariadb', 'ST_DISTANCE', '(left, right)');
  add('mysql mariadb', 'JSON_ARRAY_APPEND JSON_ARRAY_INSERT', '(json, path, value, ...)');
  add(
    'mysql',
    'REGEXP_INSTR',
    '(value, pattern, [start], [occurrence], [return_option], [match_type])'
  );
  add('mysql', 'REGEXP_SUBSTR', '(value, pattern, [start], [occurrence], [match_type])');
  add('mysql', 'GROUPING', '(expression, ...)');
  add('mariadb', 'REGEXP_INSTR REGEXP_SUBSTR', '(value, pattern)');
  add('singlestore', 'DAYNAME', '(date)');
  add('singlestore', 'SHA TO_JSON JSON_TO_ARRAY', '(value)');
  add('singlestore', 'CONV', '(value, from_base, to_base)');
  add('singlestore', 'DATE_TRUNC', '(unit, value)');
  agg('singlestore', 'PERCENTILE_CONT PERCENTILE_DISC', '(fraction) WITHIN GROUP (ORDER BY value)');
  add('doris starrocks', 'MAP', '(key, value, ...)');
  add('doris starrocks', 'TRANSLATE', '(value, from, to)');
  add('doris starrocks', 'ARRAY_SIZE', '(array)');
  agg('doris starrocks', 'APPROX_COUNT_DISTINCT ANY_VALUE', '(value)');
  add('doris', 'ARRAY STRUCT', '(value, ...)');
  add('doris', 'ARRAY_FILTER', '(lambda, array, ...)');
  add('doris', 'ARRAY_SUM', '(array)');
  add('doris', 'MILLISECONDS_DIFF', '(end, start)');
  add('doris', 'SPLIT_BY_STRING', '(value, delimiter)');
  add('doris', 'WEEKDAY', '(date)');
  add('doris', 'CURRENT_CATALOG', '()');
  agg('doris', 'COLLECT_LIST', '(value)');
  agg('doris', 'PERCENTILE_APPROX', '(value, percentile, [compression])');
  agg('doris', 'PERCENTILE_APPROX_WEIGHTED', '(value, weight, percentile, [compression])');
  add('starrocks', 'ARRAY_FILTER', '(array, filter)');
  add('starrocks', 'ARRAY_CONTAINS_ALL', '(array, other)');
  add('starrocks', 'ARRAY_INTERSECT', '(array, ...)');
  add('starrocks', 'ARRAY_REMOVE', '(array, value)');
  add('starrocks', 'ARRAY_JOIN', '(array, separator, [null_replacement])');
  add('starrocks', 'SPLIT', '(value, delimiter)');
  add('starrocks', 'PARSE_JSON TO_DAYS', '(value)');
  add('starrocks', 'STR2DATE', '(value, format)');
  add('starrocks', 'TO_BINARY', '(value, [format])');
  add('starrocks', 'ST_X ST_Y', '(point)');
  add('starrocks', 'ST_POINT', '(longitude, latitude)');
  add('starrocks', 'ST_DISTANCE_SPHERE', '(longitude1, latitude1, longitude2, latitude2)');
  add('starrocks', 'CURRENT_VERSION', '()');

  // SQL Server and Fabric.
  add('mssql fabric', 'ISNULL', '(value, replacement)');
  agg('mssql fabric', 'COUNT_BIG', '(value) → BIGINT');
  add('mssql fabric', 'CONVERT TRY_CONVERT', '(type, expression, [style])');
  add('mssql fabric', 'NEWID SYSDATETIME SYSDATETIMEOFFSET GETUTCDATE SYSUTCDATETIME', '()');
  add('mssql fabric', 'SCHEMA_NAME SUSER_NAME SUSER_SNAME', '([id])');
  add('mssql fabric', 'LEN', '(value)');
  add('mssql fabric', 'EOMONTH', '(start_date, [month_offset])');
  add('mssql fabric', 'DATEDIFF_BIG', '(unit, start, end) → BIGINT');
  add('mssql fabric', 'DATETRUNC DATENAME DATEPART', '(unit, value)');
  add('mssql fabric', 'DATETIMEFROMPARTS', '(year, month, day, hour, minute, second, millisecond)');
  add('mssql fabric', 'DATEFROMPARTS', '(year, month, day)');
  add('mssql fabric', 'ATN2', '(y, x)');
  add('mssql fabric', 'HASHBYTES', '(algorithm, input)');
  add('mssql fabric', 'PARSENAME', '(object_name, part)');
  add('mssql fabric', 'REPLICATE', '(value, count)');
  add('mssql fabric', 'STUFF');
  add('mssql fabric', 'SYSTEM_USER', '()');
  add('mssql fabric', 'IIF', '(condition, true_value, false_value)');
  table('mssql fabric', 'OPENJSON', '(json, [path])');
  table('mssql fabric', 'STRING_SPLIT', '(value, separator, [enable_ordinal])');

  add('mssql fabric', 'FORMAT', '(value, format, [culture])');
  add('mssql fabric', 'CHARINDEX', '(substring, value, [start])');
  add('mssql fabric', 'PATINDEX', '(pattern, value)');
  add('mssql fabric', 'TRANSLATE', '(value, characters, translations)');
  add('mssql fabric', 'SOUNDEX DEGREES RADIANS COT CEILING LOG10', '(value)');
  add('mssql fabric', 'DB_NAME USER_NAME', '([id])');
  add('mssql fabric', 'OBJECT_ID', '(name, [object_type])');
  add('mssql fabric', 'OBJECT_NAME', '(id, [database_id])');
  add('mssql fabric', 'SESSION_USER ERROR_MESSAGE', '()');
  add('mssql fabric', 'TIMEFROMPARTS', '(hour, minute, second, fraction, precision)');
  add(
    'mssql fabric',
    'DATETIME2FROMPARTS',
    '(year, month, day, hour, minute, second, fraction, precision)'
  );
  add('mssql fabric', 'ISJSON', '(value, [type_constraint])');
  add('mssql fabric', 'JSON_MODIFY', '(json, path, new_value)');
  add('mssql fabric', 'JSON_PATH_EXISTS', '(json, path)');
  add('mssql fabric', 'JSON_ARRAY', '([value, ...] [NULL ON NULL | ABSENT ON NULL])');
  add('mssql fabric', 'JSON_OBJECT', '([key: value, ...] [NULL ON NULL | ABSENT ON NULL])');
  add('mssql fabric', 'GROUPING', '(column)');
  add(
    'mssql fabric',
    'PERCENTILE_CONT PERCENTILE_DISC',
    '(fraction) WITHIN GROUP (ORDER BY column) OVER (...)'
  );
  agg(
    'mssql fabric',
    'APPROX_PERCENTILE_CONT APPROX_PERCENTILE_DISC',
    '(fraction) WITHIN GROUP (ORDER BY column)'
  );
  table('mssql fabric', 'GENERATE_SERIES', '(start, stop, [step])');
  add('mssql', 'COMPRESS DECOMPRESS', '(value)');
  add('mssql', 'DATALENGTH', '(value)');
  add('mssql', 'GROUPING_ID', '(column, ...)');
  add('mssql', 'CONTEXT_INFO ERROR_LINE', '()');
  add('mssql', 'AI_GENERATE_EMBEDDINGS', '(source USE MODEL model [PARAMETERS options])');
  add('mssql', 'IDENTITY', '(type, [seed, increment])');
  add('mssql fabric', 'CURRENT_TIMEZONE', '()');
  agg(
    'mssql fabric',
    'JSON_OBJECTAGG',
    '(key: value [NULL ON NULL | ABSENT ON NULL] [RETURNING json])'
  );
  agg(
    'mssql fabric',
    'JSON_ARRAYAGG',
    '(value [ORDER BY expression] [NULL ON NULL | ABSENT ON NULL] [RETURNING json])'
  );
  add('mssql fabric', 'REGEXP_LIKE', '(value, pattern, [flags])');
  add(
    'mssql fabric',
    'REGEXP_REPLACE',
    '(value, pattern, [replacement], [start], [occurrence], [flags])'
  );
  add(
    'mssql fabric',
    'REGEXP_INSTR',
    '(value, pattern, [start], [occurrence], [return_option], [flags], [group])'
  );
  add('mssql fabric', 'REGEXP_SUBSTR', '(value, pattern, [start], [occurrence], [flags], [group])');
  add('mssql fabric', 'REGEXP_COUNT', '(value, pattern, [start], [flags])');
  add('mssql', 'CONTAINS FREETEXT', '(column, search, [LANGUAGE language])');
  table(
    'mssql',
    'CONTAINSTABLE FREETEXTTABLE',
    '(table, column, search, [LANGUAGE language], [top_n])'
  );
  table('mssql', 'OPENQUERY', '(linked_server, query)');
  table('mssql', 'OPENXML', '(document, row_pattern, [flags])');
  table('mssql', 'OPENROWSET', '(provider, connection, query) | (BULK file, options)');
  table('mssql', 'OPENDATASOURCE', '(provider, connection)');
  table('fabric', 'OPENROWSET', '(BULK file, [options])');

  // Dremio, Drill and Druid.
  add('dremio', 'ARRAY_GENERATE_RANGE', '(start, stop, [step])');
  agg('dremio', 'BIT_AND BIT_OR', '(value)');
  add('dremio', 'DATE_PART', '(part, value)');
  add('dremio', 'DATE_FORMAT TO_DATE TO_CHAR', '(value, format)');
  add('dremio', 'DATE_ADD DATE_SUB', '(value, interval)');
  add('dremio', 'DATETYPE', '(value)');
  add('dremio', 'REPEATSTR', '(value, count)');
  add('dremio', 'REGEXP_MATCHES', '(value, pattern)');
  add('dremio', 'REGEXP_SPLIT', '(value, pattern, mode, limit)');
  add('drill', 'ILIKE', '(value, pattern, [escape])');
  add('drill', 'REPEATED_COUNT FLATTEN', '(array)');
  add('drill', 'TO_TIMESTAMP TO_CHAR', '(value, format)');
  add('drill', 'LEVENSHTEIN_DISTANCE', '(left, right)');
  add('druid', 'TIME_FLOOR TIME_CEIL', '(timestamp, period, [origin], [timezone])');
  add('druid', 'TIME_SHIFT', '(timestamp, period, step, [timezone])');
  add('druid', 'TIME_PARSE TIME_FORMAT', '(value, [format], [timezone])');
  add('druid', 'JSON_VALUE', '(json, path)');
  agg('druid', 'APPROX_COUNT_DISTINCT', '(value)');
  agg('druid', 'APPROX_QUANTILE', '(value, probability, [resolution])');

  // Oracle, Db2, Teradata and analytic engines.
  add('oracle', 'SYS_GUID SYSTIMESTAMP', '()');
  add('oracle', 'L2_DISTANCE', '(left, right)');
  add('oracle', 'SQUARE', '(value)');
  add('oracle', 'TO_CLOB', '(value)');
  add('oracle', 'SYS_CONTEXT', '(namespace, parameter, [length])');
  add('db2', 'VARCHAR_FORMAT TIMESTAMP_FORMAT', '(value, format)');
  add('db2', 'DAYS DECIMAL INTEGER VARCHAR HEX', '(value)');
  add('teradata', 'CHARACTERS', '(value)');
  add('teradata', 'CURDATE CURTIME', '()');
  add('teradata', 'ZEROIFNULL NULLIFZERO HASHROW', '(value)');
  add(
    'exasol',
    'DAYS_BETWEEN HOURS_BETWEEN MINUTES_BETWEEN SECONDS_BETWEEN WEEKS_BETWEEN YEARS_BETWEEN',
    '(end, start)'
  );
  add(
    'exasol',
    'ADD_DAYS ADD_HOURS ADD_MINUTES ADD_SECONDS ADD_WEEKS ADD_YEARS',
    '(value, amount)'
  );
  add('exasol', 'BIT_AND BIT_OR BIT_XOR BIT_LSHIFT BIT_RSHIFT DIV EDIT_DISTANCE', '(left, right)');
  add('exasol', 'BIT_NOT NULLIFZERO ZEROIFNULL FROM_POSIX_TIME', '(value)');
  add('exasol', 'HASHTYPE_MD5 HASH_MD5 HASH_SHA HASH_SHA1 HASH_SHA256 HASH_SHA512', '(value, ...)');
  add('exasol', 'CURDATE NOW USER CURRENT_SCHEMA SYSTIMESTAMP', '()');
  add('exasol', 'CONVERT_TZ', '(timestamp, source_tz, target_tz, [options])');
  add('exasol', 'REGEXP_LIKE REGEXP_SUBSTR', '(value, pattern, [flags])');
  add('exasol', 'JSON_VALUE JSON_EXTRACT', '(json, path)');
  agg('exasol', 'APPROXIMATE_COUNT_DISTINCT EVERY VAR_POP', '(value)');
  agg('exasol', 'GROUP_CONCAT', '(value [SEPARATOR delimiter])');
  add('vertica', 'TIME_SLICE', '(value, length, [unit])');
  agg('vertica', 'APPROXIMATE_COUNT_DISTINCT', '(value, [error_tolerance])');
  // Apache Flink's SQL system functions and windowing TVFs. TABLE and
  // DESCRIPTOR are argument syntax, not scalar functions.
  add('flink', 'LOG10 LOG2 CEILING SINH COSH TANH COT DEGREES RADIANS', '(value)');
  add('flink', 'E UUID NOW CURRENT_ROW_TIMESTAMP LOCALTIME LOCALTIMESTAMP', '()');
  add('flink', 'RAND', '([seed])');
  add('flink', 'RAND_INTEGER', '([seed,] bound)');
  add('flink', 'BIN HEX UNHEX', '(value)');
  add('flink', 'TRUNCATE', '(value, places)');
  add('flink', 'CHARACTER_LENGTH INITCAP FROM_BASE64 TO_BASE64 URL_DECODE URL_ENCODE', '(string)');
  add('flink', 'BTRIM', '(string, [characters])');
  add('flink', 'PRINTF', '(format, [values...])');
  add('flink', 'OVERLAY', '(string PLACING replacement FROM start [FOR length])');
  add('flink', 'STARTSWITH ENDSWITH INSTR', '(string, substring)');
  add('flink', 'REGEXP REGEXP_COUNT REGEXP_INSTR REGEXP_SUBSTR', '(string, pattern)');
  add('flink', 'REGEXP_EXTRACT REGEXP_EXTRACT_ALL', '(string, pattern, [group])');
  add('flink', 'TRANSLATE', '(string, from_chars, to_chars)');
  add('flink', 'LPAD RPAD', '(string, length, pad)');
  add('flink', 'CHR', '(code)');
  add('flink', 'DECODE', '(binary, charset)');
  add('flink', 'ENCODE', '(string, charset)');
  add('flink', 'LOCATE', '(substring, string, [start])');
  add('flink', 'PARSE_URL', '(url, part, [key])');
  add('flink', 'SPLIT', '(string, delimiter)');
  add('flink', 'SPLIT_INDEX', '(string, delimiter, index)');
  add('flink', 'STR_TO_MAP', '(string, [pair_delimiter, key_value_delimiter])');
  add('flink', 'ELT', '(index, value, ...)');
  add(
    'flink',
    'YEAR QUARTER MONTH WEEK DAYOFYEAR DAYOFMONTH DAYOFWEEK HOUR MINUTE SECOND',
    '(timepoint)'
  );
  add('flink', 'DATE_FORMAT', '(timestamp, format)');
  add('flink', 'TIMESTAMPADD', '(unit, interval, timepoint)');
  add('flink', 'CONVERT_TZ', '(timestamp, from_zone, to_zone)');
  add('flink', 'FROM_UNIXTIME', '(seconds, [format])');
  add('flink', 'UNIX_TIMESTAMP', '([string, [format]])');
  add('flink', 'TO_DATE TO_TIMESTAMP', '(string, [format])');
  add('flink', 'TO_TIMESTAMP_LTZ', '(number, [precision]) | (string, [format, [zone]])');
  add('flink', 'PROCTIME', '()');
  add('flink', 'CURRENT_WATERMARK', '(rowtime)');
  add('flink', 'TYPEOF', '(value, [force_serializable])');
  add('flink', 'CARDINALITY', '(array_or_map)');
  add('flink', 'ELEMENT ARRAY_DISTINCT ARRAY_REVERSE ARRAY_MAX ARRAY_MIN', '(array)');
  add(
    'flink',
    'ARRAY_APPEND ARRAY_PREPEND ARRAY_CONTAINS ARRAY_POSITION ARRAY_REMOVE',
    '(array, element)'
  );
  add('flink', 'ARRAY_SLICE', '(array, start, [end])');
  add('flink', 'ARRAY_SORT', '(array, [ascending, [null_first]])');
  add('flink', 'ARRAY_UNION ARRAY_EXCEPT ARRAY_INTERSECT', '(left_array, right_array)');
  add('flink', 'ARRAY_CONCAT', '(array, ...)');
  add('flink', 'ARRAY_JOIN', '(array, delimiter, [null_replacement])');
  add('flink', 'MAP_KEYS MAP_VALUES MAP_ENTRIES', '(map)');
  add('flink', 'MAP_UNION', '(map, ...)');
  add('flink', 'MAP_FROM_ARRAYS', '(keys, values)');
  add('flink', 'JSON_QUOTE JSON_UNQUOTE', '(string)');
  add('flink', 'JSON_EXISTS', '(json, path, [on_error])');
  add('flink', 'JSON_STRING JSON', '(value)');
  add('flink', 'JSON_OBJECT', '([KEY] key VALUE value, ...)');
  add('flink', 'JSON_ARRAY ROW', '(value, ...)');
  add('flink', 'PARSE_JSON TRY_PARSE_JSON', '(string, [allow_duplicate_keys])');
  add('flink', 'OBJECT_OF', '(class_name, [key, value, ...])');
  add('flink', 'SHA1 SHA224 SHA256 SHA384 SHA512', '(string)');
  add('flink', 'SHA2', '(string, hash_length)');
  agg('flink', 'PERCENTILE', '(value, percentage, [frequency])');
  agg('flink', 'VAR_POP VAR_SAMP COLLECT JSON_ARRAYAGG', '(expression)');
  agg('flink', 'JSON_OBJECTAGG', '([KEY] key VALUE value)');
  agg('flink', 'GROUP_ID', '()');
  agg('flink', 'GROUPING GROUPING_ID', '(expression, ...)');
  table('flink', 'TUMBLE', '(TABLE data, DESCRIPTOR(timecol), size, [offset])');
  table('flink', 'HOP', '(TABLE data, DESCRIPTOR(timecol), slide, size, [offset])');
  table('flink', 'CUMULATE', '(TABLE data, DESCRIPTOR(timecol), step, size)');
  table('flink', 'SESSION', '(TABLE data [PARTITION BY keys], DESCRIPTOR(timecol), gap)');
  table('flink', 'ML_PREDICT', '(TABLE input, MODEL model, DESCRIPTOR(features), [config])');
  table(
    'flink',
    'VECTOR_SEARCH',
    '(TABLE vectors, query_vector, DESCRIPTOR(index_column), top_k, [config])'
  );
  table('flink', 'TO_CHANGELOG', '(TABLE input, [op, op_mapping, produces_full_deletes])');
  table('flink', 'FROM_CHANGELOG', '(TABLE input, [op, op_mapping, error_handling])');
  agg('soql solr', 'COUNT', '(expression | *) → INTEGER');
  agg('soql solr', 'SUM AVG MIN MAX', '(field)');
  agg('soql', 'COUNT_DISTINCT', '(field)');
  add(
    'soql',
    'CALENDAR_MONTH CALENDAR_QUARTER CALENDAR_YEAR DAY_IN_MONTH DAY_IN_WEEK DAY_IN_YEAR DAY_ONLY FISCAL_MONTH FISCAL_QUARTER FISCAL_YEAR HOUR_IN_DAY WEEK_IN_MONTH WEEK_IN_YEAR',
    '(date)'
  );
  add('soql', 'FORMAT CONVERTCURRENCY CONVERTTIMEZONE TOLABEL', '(field)');

  add('oracle exasol', 'SYS_CONNECT_BY_PATH', '(value, delimiter)');
  add('oracle exasol', 'LPAD RPAD', '(value, length, [padding])');
  add('oracle exasol', 'LOCALTIMESTAMP', '([precision])');
  agg(
    'oracle exasol teradata',
    'REGR_AVGX REGR_AVGY REGR_COUNT REGR_INTERCEPT REGR_R2 REGR_SLOPE REGR_SXX REGR_SXY REGR_SYY',
    '(y, x)'
  );
  add('oracle', 'CONVERT', '(value, target_charset, [source_charset])');
  add('oracle', 'SOUNDEX TO_LOB UNISTR', '(value)');
  add('oracle', 'STANDARD_HASH', '(value, [method])');
  add('oracle', 'BITMAP_BUCKET_NUMBER BITMAP_BIT_POSITION', '(value)');
  agg('oracle', 'BITMAP_CONSTRUCT_AGG BITMAP_OR_AGG', '(value)');
  agg('oracle', 'BIT_AND_AGG BIT_OR_AGG BIT_XOR_AGG APPROX_COUNT_DISTINCT ANY_VALUE', '(value)');
  table('oracle', 'TABLE', '(collection)');
  add('exasol teradata', 'TRUNC', '(value, [precision_or_format])');
  add('exasol teradata', 'INSTR', '(value, substring, [start], [occurrence])');
  add('exasol teradata', 'NVL', '(value, fallback)');
  add('exasol teradata', 'DAYOFWEEK', '(date)');
  add('exasol', 'TRUNCATE', '(value, [precision_or_format])');
  add('exasol', 'YEAR MONTH WEEK', '(date)');
  add('teradata', 'BEGIN END', '(period)');
  add('teradata', 'CARDINALITY', '(array)');
  add('teradata', 'TO_NUMBER TO_CHAR', '(value, [format])');
  add('teradata', 'NVL2', '(value, if_not_null, if_null)');
  add('teradata', 'RANDOM', '(lower, upper)');
  add('redshift', 'ARRAY', '(value, ...)');
  add('redshift', 'GET_ARRAY_LENGTH', '(array)');
  add('redshift', 'JSON_TYPEOF', '(value)');
  add('redshift', 'ST_ASEWKT', '(geometry)');
  add('redshift', 'ST_GEOMFROMEWKT', '(ewkt)');
  add('redshift', 'ST_GEOGFROMTEXT', '(wkt, [srid])');
  add('redshift', 'FROM_HEX SOUNDEX LEN', '(value)');
  add('redshift', 'GETBIT', '(value, position)');
  add('redshift', 'COLLATE', '(value, collation)');
  add('drill', 'STRPOS', '(value, substring)');
  add('drill', 'TO_DATE TO_NUMBER', '(value, format)');
  add('drill', 'DATE_ADD', '(value, interval)');
  add('drill', 'RAND', '([seed])');
  add('drill', 'UNIX_TIMESTAMP', '([value], [format])');
  add('drill', 'POW', '(base, exponent)');
  agg('drill', 'ANY_VALUE', '(value)');
  add('dremio', 'SOUNDEX LOG2 LOG10', '(value)');
  add('dremio', 'CONVERT_TIMEZONE', '([source_zone], target_zone, timestamp)');
  add('dremio', 'REGEXP_LIKE', '(value, pattern)');
  add('flink', 'TIMESTAMPDIFF', '(unit, start, end)');
  add('vertica', 'NOW', '()');
  add('vertica', 'MAPKEYS', '(map)');
  agg('vertica', 'GROUPING_ID', '(expression, ...)');
  agg('vertica', 'IMPLODE', '(value)');

  // Spark, Databricks, Impala and Hive.
  agg(hadoop, 'COLLECT_LIST COLLECT_SET', '(value)');
  add(hadoop, 'DATE_FORMAT', '(value, pattern)');
  add(hadoop, 'TO_DATE', '(value, [format])');
  add(hadoop, 'DATEDIFF', '(end, start) → INTEGER');
  add(hadoop, 'DATE_ADD DATE_SUB', '(value, days)');
  add(hadoop, 'FROM_UNIXTIME UNIX_TIMESTAMP', '(value, [format])');
  add(hadoop, 'GET_JSON_OBJECT', '(json, path)');
  add(hadoop, 'NAMED_STRUCT', '(name, value, ...)');
  add(hadoop, 'BASE64 UNBASE64 SIZE', '(value)');
  add(hadoop, 'SEQUENCE', '(start, stop, [step])');
  add(hadoop, 'ARRAY MAP STRUCT');
  both(hadoop, 'EXPLODE POSEXPLODE INLINE', '(collection)');
  agg(hadoop, 'PERCENTILE_APPROX', '(value, percentile, [accuracy])');
  add('impala', 'NDV', '(value)', 'aggregate');
  both(spark, 'EXPLODE_OUTER POSEXPLODE_OUTER INLINE_OUTER', '(collection)');
  add(spark, 'DATEADD', '(value, days)');
  add(spark, 'TIMESTAMPADD', '(unit, amount, value)');
  add(spark, 'TRY_ADD TRY_SUBTRACT TRY_MULTIPLY TRY_DIVIDE', '(left, right)');
  add(spark, 'ELEMENT_AT TRY_ELEMENT_AT', '(collection, key)');
  add(spark, 'FROM_UTC_TIMESTAMP TO_UTC_TIMESTAMP', '(timestamp, time_zone)');
  add(spark, 'TO_TIMESTAMP TO_UNIX_TIMESTAMP', '(value, [format])');
  add(
    spark,
    'BIGINT BOOLEAN DOUBLE FLOAT INT TIMESTAMP_LTZ TIMESTAMP_NTZ JSON_OBJECT_KEYS',
    '(value)'
  );
  add(spark, 'MAP_FROM_ARRAYS', '(keys, values)');
  add(spark, 'SLICE', '(array, start, length)');
  add(spark, 'SHIFTLEFT SHIFTRIGHT BIT_GET', '(value, position)');
  add(spark, 'CURDATE', '()');
  add(spark, 'FORMAT_STRING', '(format, ...)');
  add(spark, 'RLIKE ILIKE', '(value, pattern)');
  add(spark, 'AGGREGATE', '(array, initial, merge, [finish])');
  add(spark, 'TRANSFORM FILTER EXISTS', '(array, function)');
  add('databricks', 'TRY_TO_TIMESTAMP', '(value, [format])');

  add('sparksql databricks hive', 'LOCATE', '(substring, value, [start])');
  add('sparksql databricks hive', 'TRANSLATE', '(value, from, to)');
  add('sparksql databricks hive', 'LEVENSHTEIN', '(left, right)');
  add('sparksql databricks hive', 'ENCODE', '(value, charset)');
  add('hive', 'DECODE', '(value, charset)');
  add('sparksql databricks hive', 'ELT', '(index, value, ...)');
  add('sparksql databricks hive', 'SHA', '(value)');
  add('hive', 'SHA1', '(value)');
  add('sparksql databricks hive', 'SHA2', '(value, bits)');
  add('sparksql databricks hive', 'POW', '(base, exponent)');
  add('sparksql databricks hive', 'FACTORIAL LOG2 LOG10', '(value)');
  add('sparksql databricks hive', 'STR_TO_MAP', '(value, [pair_delimiter], [key_value_delimiter])');
  add('sparksql databricks hive', 'CURRENT_DATABASE', '()');
  both('sparksql databricks hive', 'STACK', '(rows, expression, ...)');
  both('sparksql databricks hive', 'JSON_TUPLE', '(json, path, ...)');
  // Apache Hive 4.2 FunctionRegistry. Keep Hive signatures independent
  // where Spark takes additional arguments, such as SORT_ARRAY.
  add('hive', 'CURRENT_SCHEMA CURRENT_CATALOG CURRENT_GROUPS LOGGED_IN_USER', '()');
  add('hive', 'UUID VERSION BUILDVERSION E', '()');
  add('hive', 'TYPEOF ISNULL ISNOTNULL', '(value)');
  add('hive', 'IF', '(condition, true_value, false_value)');
  add('hive', 'LPAD RPAD', '(value, length, padding)');
  add('hive', 'SOUNDEX UCASE LCASE QUOTE CHARACTER_LENGTH OCTET_LENGTH CRC32', '(value)');
  add('hive', 'CBRT CEILING DEGREES RADIANS SINH COSH TANH BIN', '(value)');
  add('hive', 'BROUND', '(value, [digits])');
  add('hive', 'PMOD', '(dividend, divisor)');
  add('hive', 'WIDTH_BUCKET', '(value, lower, upper, buckets)');
  add('hive', 'SHIFTLEFT SHIFTRIGHT SHIFTRIGHTUNSIGNED', '(value, bits)');
  add('hive', 'CONV', '(value, from_base, to_base)');
  add('hive', 'MID', '(value, start, [length])');
  add('hive', 'SUBSTRING_INDEX', '(value, delimiter, count)');
  add('hive', 'FIELD', '(value, candidate, ...)');
  add('hive', 'FIND_IN_SET', '(value, list)');
  add('hive', 'FORMAT_NUMBER', '(value, digits_or_format)');
  add('hive', 'PRINTF', '(format, ...)');
  add('hive', 'HASH MURMUR_HASH', '(value, ...)');
  add('hive', 'SENTENCES', '(text, [language], [country])');
  add('hive', 'SPACE', '(length)');
  add('hive', 'WEEKOFYEAR DAYOFMONTH DAYOFWEEK', '(date)');
  add('hive', 'FROM_UTC_TIMESTAMP TO_UTC_TIMESTAMP', '(timestamp, time_zone)');
  add('hive', 'TO_UNIX_TIMESTAMP', '(value, [format])');
  add('hive', 'TO_EPOCH_MILLI', '(timestamp)');
  add(
    'hive',
    'FLOOR_YEAR FLOOR_QUARTER FLOOR_MONTH FLOOR_WEEK FLOOR_DAY FLOOR_HOUR FLOOR_MINUTE FLOOR_SECOND',
    '(timestamp)'
  );
  add('hive', 'ARRAY_CONTAINS ARRAY_APPEND ARRAY_POSITION ARRAY_REMOVE', '(array, value)');
  add('hive', 'SORT_ARRAY ARRAY_DISTINCT ARRAY_MIN ARRAY_MAX ARRAY_COMPACT', '(array)');
  add('hive', 'SORT_ARRAY_BY', '(array, field, ..., [direction])');
  add('hive', 'ARRAY_INTERSECT ARRAY_EXCEPT ARRAY_UNION', '(left, right)');
  add('hive', 'ARRAY_JOIN', '(array, delimiter, [null_replacement])');
  add('hive', 'ARRAY_SLICE', '(array, start, length)');
  add('hive', 'MAP_KEYS MAP_VALUES', '(map)');
  add('hive', 'CREATE_UNION', '(tag, value, ...)');
  add('hive', 'EXTRACT_UNION', '(value, [tag])');
  add('hive', 'JSON_READ', '(json, type)');
  add('hive', 'PARSE_JSON', '(json)');
  add('hive', 'VARIANT_GET TRY_VARIANT_GET', '(variant, path, [type])');
  add(
    'hive',
    'XPATH XPATH_STRING XPATH_BOOLEAN XPATH_NUMBER XPATH_DOUBLE XPATH_FLOAT XPATH_LONG XPATH_INT XPATH_SHORT',
    '(xml, path)'
  );
  add('hive', 'PARSE_URL', '(url, part, [key])');
  both('hive', 'PARSE_URL_TUPLE', '(url, part, ...)');
  add('hive', 'GROUPING', '(column, ...)');
  agg('hive', 'STD APPROX_DISTINCT', '(value)');
  agg('hive', 'PERCENTILE PERCENTILE_CONT PERCENTILE_DISC', '(value, percentile)');
  agg('hive', 'HISTOGRAM_NUMERIC', '(value, bins)');
  agg('hive', 'NGRAMS', '(sentences, n, k, [precision])');
  agg('hive', 'CONTEXT_NGRAMS', '(sentences, context, k, [precision])');
  agg(
    'hive',
    'REGR_AVGX REGR_AVGY REGR_COUNT REGR_INTERCEPT REGR_R2 REGR_SLOPE REGR_SXX REGR_SXY REGR_SYY',
    '(independent, dependent)'
  );
  add(spark, 'ARRAY_JOIN', '(array, delimiter, [null_replacement])');
  add(spark, 'ARRAY_POSITION', '(array, value)');
  add(spark, 'SORT_ARRAY', '(array, [ascending])');
  add(spark, 'REDUCE', '(array, initial, merge, [finish])');
  add(spark, 'MAP_FROM_ENTRIES', '(entries)');
  add(spark, 'MAP_KEYS MAP_VALUES MAP_ENTRIES', '(map)');
  add(spark, 'ARRAY_UNION', '(left, right)');
  add(spark, 'FROM_JSON FROM_CSV', '(value, schema, [options])');
  add(spark, 'SCHEMA_OF_JSON SCHEMA_OF_CSV', '(value, [options])');
  add(spark, 'TO_CSV', '(value, [options])');
  add(spark, 'PARSE_URL', '(url, part, [key])');
  add(spark, 'PARSE_JSON TRY_PARSE_JSON', '(json)');
  add(spark, 'TO_BINARY TRY_TO_BINARY', '(value, [format])');
  add(spark, 'TO_NUMBER TRY_TO_NUMBER TO_CHAR', '(value, format)');
  add(spark, 'STRING', '(value)');
  add(spark, 'COT SEC RINT SIGNUM ISNAN COLLATION', '(value)');
  add(spark, 'FORMAT_NUMBER', '(value, decimals)');
  add(spark, 'SUBSTRING_INDEX', '(value, delimiter, count)');
  add(spark, 'STARTSWITH ENDSWITH', '(value, substring)');
  add(spark, 'REGEXP_INSTR REGEXP_COUNT REGEXP_SUBSTR', '(value, pattern)');
  add(spark, 'RANDN', '([seed])');
  add(spark, 'UNIFORM', '(min, max, [seed])');
  add(spark, 'MAKE_DATE', '(year, month, day)');
  add(
    spark,
    'MAKE_INTERVAL',
    '([years], [months], [weeks], [days], [hours], [minutes], [seconds])'
  );
  add(spark, 'CONVERT_TIMEZONE', '([source_zone], target_zone, timestamp)');
  add(spark, 'UNIX_SECONDS UNIX_MILLIS UNIX_MICROS', '(timestamp)');
  add(spark, 'TIMESTAMP_SECONDS TIMESTAMP_MILLIS TIMESTAMP_MICROS', '(value)');
  add(spark, 'MONTHNAME UNIX_DATE', '(date)');
  add(spark, 'DATE_FROM_UNIX_DATE', '(days)');
  add('sparksql', 'TIMESTAMPDIFF', '(unit, start, end)');
  add(
    spark,
    'CURRENT_TIMEZONE CURRENT_CATALOG CURRENT_SCHEMA SESSION_USER VERSION LOCALTIMESTAMP',
    '()'
  );
  add(spark, 'GETBIT', '(value, position)');
  add(spark, 'BITMAP_BIT_POSITION BITMAP_BUCKET_NUMBER', '(value)');
  add(spark, 'BITMAP_COUNT', '(bitmap)');
  agg(spark, 'BITMAP_OR_AGG', '(bitmap)');
  agg(spark, 'BITMAP_CONSTRUCT_AGG', '(position)');
  agg(spark, 'FIRST LAST', '(value, [ignore_nulls])');
  agg(spark, 'BOOL_AND BOOL_OR MEDIAN SKEWNESS', '(value)');
  agg(spark, 'APPROX_COUNT_DISTINCT', '(value, [relative_sd])');
  agg(spark, 'APPROX_TOP_K', '(value, [k], [max_items])');
  agg(spark, 'APPROX_TOP_K_ACCUMULATE', '(value, [max_items])');
  agg(spark, 'APPROX_TOP_K_COMBINE', '(state, [max_items])');
  add(spark, 'APPROX_TOP_K_ESTIMATE', '(state, [k])');
  agg(spark, 'GROUPING_ID', '([column, ...])');
  table(spark, 'RANGE', '([start,] end, [step], [partitions])');
  add('sparksql', 'DATE_DIFF', '(end, start)');
  add('sparksql', 'RANDSTR', '(length, [seed])');
  add('databricks', 'DATE_DIFF', '(end, start) | (unit, start, end)');
  add('databricks', 'TIMEDIFF', '(unit, start, end)');
  add('databricks', 'CHARINDEX', '(substring, value, [start])');
  add('databricks', 'CURRENT_VERSION', '()');
  add('databricks', 'RANDSTR', '(length)');
  both('databricks', 'IDENTIFIER', '(object_name)');
  table('databricks', 'READ_FILES', '(path, [option => value], ...)');

  // Presto, Trino and Athena.
  agg(trino, 'APPROX_DISTINCT BITWISE_AND_AGG BITWISE_OR_AGG', '(value)');
  add(trino, 'JSON_FORMAT JSON_PARSE', '(value)');
  agg(trino, 'ARBITRARY SET_AGG HISTOGRAM', '(value)');
  agg(trino, 'MAX_BY MIN_BY', '(value, key, [count])');
  add(trino, 'BITWISE_AND BITWISE_OR BITWISE_XOR', '(left, right)');
  add(trino, 'CARDINALITY BITWISE_NOT DOW DOY TO_UNIXTIME TO_UTF8 FROM_UTF8', '(value)');
  add(trino, 'DATE_FORMAT DATE_PARSE FORMAT_DATETIME PARSE_DATETIME', '(value, format)');
  add(trino, 'DATE_ADD', '(unit, amount, value)');
  add(trino, 'DATE_DIFF', '(unit, start, end) → INTEGER');
  add(trino, 'AT_TIMEZONE WITH_TIMEZONE', '(timestamp, zone)');
  add(trino, 'FROM_UNIXTIME', '(timestamp, [zone])');
  add(trino, 'ELEMENT_AT', '(collection, key)');
  add('presto athena dune', 'SEQUENCE', '(start, stop, [step])');
  both('trino', 'SEQUENCE', '(start, stop, [step])');
  add(trino, 'SPLIT_TO_MAP', '(value, entry_delimiter, key_value_delimiter)');
  add(trino, 'SLICE', '(array, start, length)');
  add(trino, 'LEVENSHTEIN_DISTANCE', '(left, right)');
  add(trino, 'ROW', '(value, ...)');
  add(trino, 'TO_BASE FROM_BASE', '(value, radix)');
  add(trino, 'TRANSFORM FILTER', '(array, function)');
  add(trino, 'REDUCE', '(array, initial, input_function, output_function)');

  add('dune', 'VARBINARY_TO_UINT256 VARBINARY_TO_INT256 VARBINARY_TO_BIGINT', '(value)');
  add('dune', 'VARBINARY_SUBSTRING', '(value, start, length)');

  add(trino, 'MAP', '([keys, values])');
  add(trino, 'MAP_KEYS MAP_VALUES MAP_ENTRIES', '(map)');
  add(trino, 'MAP_FILTER', '(map, predicate)');
  add(trino, 'MAP_FROM_ENTRIES', '(entries)');
  add(trino, 'ARRAY_MIN ARRAY_MAX FLATTEN', '(array)');
  add(trino, 'ARRAY_POSITION ARRAY_REMOVE CONTAINS', '(array, value)');
  add(trino, 'ARRAY_EXCEPT ARRAY_UNION', '(left, right)');
  add(trino, 'ARRAY_JOIN', '(array, delimiter, [null_replacement])');
  add(trino, 'ANY_MATCH ALL_MATCH NONE_MATCH', '(array, predicate)');
  add(trino, 'REGEXP_SPLIT', '(value, pattern)');
  add(trino, 'STRPOS', '(value, substring, [instance])');
  add(trino, 'LPAD RPAD', '(value, size, padding)');
  add(trino, 'FROM_BASE32 TO_BASE32 TO_HEX SHA1', '(value)');
  add(trino, 'POW', '(base, exponent)');
  add(trino, 'TRUNCATE', '(value, [digits])');
  add(trino, 'WIDTH_BUCKET', '(value, low, high, count)');
  add(trino, 'LOG10 LOG2 IS_NAN', '(value)');
  add(trino, 'TRY', '(expression)');
  add(trino, 'DAY_OF_MONTH DAY_OF_WEEK DAY_OF_YEAR WEEK_OF_YEAR LAST_DAY_OF_MONTH', '(value)');
  add(trino, 'CURRENT_TIMEZONE', '()');
  add(trino, 'FROM_ISO8601_DATE FROM_ISO8601_TIMESTAMP TO_ISO8601', '(value)');
  agg(trino, 'REGR_INTERCEPT REGR_SLOPE', '(y, x)');
  agg(trino, 'BITWISE_XOR_AGG SKEWNESS', '(value)');
  add('trino presto', 'TO_CHAR', '(timestamp, format)');
  agg('trino presto', 'TDIGEST_AGG', '(value, [weight])');
  add('trino athena dune', 'FORMAT', '(format, ...)');
  add('trino athena dune', 'TRANSLATE', '(value, from, to)');
  add('trino athena dune', 'SOUNDEX FROM_ISO8601_TIMESTAMP_NANOS', '(value)');
  add('trino', 'ARRAY_FIRST', '(array, [predicate])');
  add('trino', 'ARRAY_LAST', '(array)');
  add('presto', 'ARRAY_SUM', '(array)');
  agg('presto', 'REGR_AVGX REGR_AVGY REGR_COUNT REGR_R2 REGR_SXX REGR_SXY REGR_SYY', '(y, x)');

  // ClickHouse names are case-sensitive. Keep their native spelling on insert.
  add(
    'clickhouse',
    'toStartOfSecond toStartOfMinute toStartOfHour toStartOfDay toStartOfMonth toStartOfQuarter toStartOfYear toStartOfMicrosecond toStartOfMillisecond toMonday toDayOfWeek toISOWeek toISOYear',
    '(value, [timezone])'
  );
  add(
    'clickhouse',
    'toDate toDateTime toString toUInt64 toInt64 toFloat64 toTypeName isInfinite',
    '(value)'
  );
  add(
    'clickhouse',
    'now today yesterday currentDatabase currentSchemas randCanonical UTCTimestamp',
    '()'
  );
  add(
    'clickhouse',
    'arrayCompact arrayDistinct arrayMax arrayMin arraySum arrayReverse arraySort arrayReverseSort arrayJoin',
    '(array)'
  );
  add('clickhouse', 'arrayConcat arrayExcept', '(array, other)');
  add('clickhouse', 'arrayMap arrayFilter', '(lambda, array, ...)');
  add('clickhouse', 'arraySlice', '(array, offset, [length])');
  add('clickhouse', 'has', '(array, value)');
  add('clickhouse', 'JSONExtractString JSONExtractRaw', '(json, key_or_index, ...)');
  add('clickhouse', 'dateTrunc', '(unit, value, [timezone])');
  add('clickhouse', 'dateAdd dateSub timestampAdd timestampSub', '(unit, amount, value)');
  add('clickhouse', 'formatDateTime parseDateTime DATE_FORMAT', '(value, format, [timezone])');
  add(
    'clickhouse',
    'editDistance levenshteinDistance jaroWinklerSimilarity cosineDistance L2Distance',
    '(left, right)'
  );
  add('clickhouse', 'countMatches regexpExtract match ilike notLike', '(value, pattern)');
  add('clickhouse', 'splitByChar splitByString splitByRegexp', '(separator, value, [max_parts])');
  add('clickhouse', 'substringIndex', '(value, delimiter, count)');
  add('clickhouse', 'trimBoth trimLeft trimRight cityHash64 length', '(value)');
  add('clickhouse', 'substring', '(value, offset, [length])');
  agg(
    'clickhouse',
    'uniq uniqExact any groupArray groupUniqArray groupBitAnd groupBitOr groupBitXor',
    '(value)'
  );
  agg('clickhouse', 'argMax argMin', '(arg, value)');
  agg('clickhouse', 'sumIf avgIf minIf maxIf', '(value, condition)');
  agg('clickhouse', 'countIf', '(condition)');
  table('clickhouse', 'numbers', '(count)');

  add('clickhouse', 'pow power', '(base, exponent)');
  add('clickhouse', 'log2 log10 isNaN is_nan toFloat32 toUInt8 toUUID', '(value)');
  add(
    'clickhouse',
    'toYYYYMM toDayOfMonth toDayOfYear DAYOFWEEK DAY_OF_WEEK LAST_DAY',
    '(value, [timezone])'
  );
  add(
    'clickhouse',
    'dateDiff DATE_DIFF timestampDiff TIMESTAMP_DIFF',
    '(unit, start, end, [timezone])'
  );
  add('clickhouse', 'DATE_ADD DATE_SUB TIMESTAMP_ADD TIMESTAMP_SUB', '(unit, amount, value)');
  add('clickhouse', 'addDate subDate', '(value, interval)');
  add('clickhouse', 'toIntervalSecond', '(count)');
  add('clickhouse', 'date_bin', '(value, interval, [origin], [timezone])');
  add('clickhouse', 'DATE_TRUNC', '(unit, value, [timezone])');
  add('clickhouse', 'str_to_date', '(value, format, [timezone])');
  add('clickhouse', 'toDateTime64', '(value, precision, [timezone])');
  add('clickhouse', 'toUnixTimestamp64Milli', '(timestamp)');
  add('clickhouse', 'fromUnixTimestamp64Milli', '(milliseconds, [timezone])');
  add('clickhouse', 'current_timestamp current_date current_database tcpPort', '()');
  add('clickhouse', 'current_schemas', '(include_implicit)');
  add('clickhouse', 'concat', '(value, ...)');
  add('clickhouse', 'concat_ws', '(separator, value, ...)');
  add('clickhouse', 'lpad rpad', '(value, length, [padding])');
  add('clickhouse', 'startsWith starts_with endsWith', '(value, substring)');
  add('clickhouse', 'substringUTF8', '(value, offset, [length])');
  add('clickhouse', 'SUBSTRING_INDEX', '(value, delimiter, count)');
  add('clickhouse', 'locate', '(substring, value, [start])');
  add('clickhouse', 'translate', '(value, from, to)');
  add('clickhouse', 'ltrim rtrim notEmpty soundex hex unhex MD5 SHA1 identity', '(value)');
  add('clickhouse', 'trunc', '(value, [digits])');
  add('clickhouse', 'sipHash64 farmFingerprint64', '(value, ...)');
  add('clickhouse', 'bar', '(value, min, max, [width])');
  add('clickhouse', 'formatReadableSize', '(bytes)');
  add('clickhouse', 'transform', '(value, keys, values, [default])');
  add('clickhouse', 'ifNull', '(value, fallback)');
  add('clickhouse', 'dictGet', '(dictionary, attribute, id)');
  add('clickhouse', 'dictGetOrDefault', '(dictionary, attribute, id, default)');
  add('clickhouse', 'getSubcolumn', '(column, name)');
  add('clickhouse', 'map', '(key, value, ...)');
  add('clickhouse', 'mapKeys mapValues', '(map)');
  add('clickhouse', 'arrayZip', '(array, ...)');
  add('clickhouse', 'arrayFirst', '(predicate, array, ...)');
  add('clickhouse', 'range', '([start,] end, [step])');
  add('clickhouse', 'hasAny', '(left, right)');
  add('clickhouse', 'JSONExtractKeysAndValuesRaw', '(json, [key_or_index, ...])');
  add('clickhouse', 'JSONExtract', '(json, [key_or_index, ...], type)');
  add('clickhouse', 'lagInFrame leadInFrame', '(value, [offset], [default])');
  agg('clickhouse', 'corr', '(left, right)');
  agg('clickhouse', 'medianBFloat16', '(value)');
  agg('clickhouse', 'quantileDD', '(accuracy, [level])(value)');
  agg('clickhouse', 'studentTTestOneSample', '(population_mean, [confidence_level])(value)');
  table('clickhouse', 'generateSeries generate_series', '(start, stop, [step])');
  table('clickhouse', 'numbers_mt', '(count)');
  table('clickhouse', 'remote remoteSecure', '(addresses, database, table, [user], [password])');
  table('clickhouse', 'cluster clusterAllReplicas', '(cluster, database, table)');
  table('clickhouse', 'merge', '(database, table_regexp)');
  table('clickhouse', 'file', '(path, [format], [structure])');
  table('clickhouse', 'url s3 hdfs', '(url, [format], [structure])');
  table('clickhouse', 'mysql postgresql', '(host, database, table, user, password)');
  table('clickhouse', 'sqlite', '(file, table)');
  table('clickhouse', 'view', '(subquery)');

  // Snowflake.
  add('snowflake', 'ARRAY_CONSTRUCT ARRAY_CONSTRUCT_COMPACT', '([value, ...])');
  agg('snowflake', 'ARRAY_UNION_AGG', '(array)');
  agg('snowflake', 'ARRAY_UNIQUE_AGG', '(value)');
  agg('snowflake', 'OBJECT_AGG', '(key, value)');
  add('snowflake', 'OBJECT_INSERT', '(object, key, value, [update])');
  agg('snowflake', 'APPROX_TOP_K', '(value, [k], [counters])');
  agg('snowflake', 'APPROX_TOP_K_ACCUMULATE', '(value, counters)');
  agg('snowflake', 'APPROX_TOP_K_COMBINE', '(state, [counters])');
  add(
    'snowflake',
    'ARRAY_FLATTEN OBJECT_KEYS IS_NULL_VALUE PARSE_JSON TRY_PARSE_JSON TO_GEOGRAPHY TO_GEOMETRY',
    '(value)'
  );
  add('snowflake', 'ARRAY_GENERATE_RANGE', '(start, stop, [step])');
  add('snowflake', 'OBJECT_CONSTRUCT OBJECT_CONSTRUCT_KEEP_NULL', '(key, value, ...)');
  add('snowflake', 'GET GET_PATH', '(value, path)');
  add(
    'snowflake',
    'DIV0 DIV0NULL BITAND BIT_AND BITXOR BIT_XOR BITOR BIT_OR BOOLXOR',
    '(left, right)'
  );
  add('snowflake', 'BITNOT BIT_NOT ZEROIFNULL NULLIFZERO DAYOFWEEKISO WEEKISO', '(value)');
  add('snowflake', 'BITSHIFTLEFT BIT_SHIFTLEFT BITSHIFTRIGHT BIT_SHIFTRIGHT', '(value, count)');
  agg(
    'snowflake',
    'BITANDAGG BITAND_AGG BIT_AND_AGG BIT_ANDAGG BITORAGG BITOR_AGG BIT_ORAGG BIT_OR_AGG BITXORAGG BITXOR_AGG BIT_XOR_AGG BIT_XORAGG SKEW',
    '(value)'
  );
  add('snowflake', 'GREATEST_IGNORE_NULLS LEAST_IGNORE_NULLS', '(value, ...)');
  add('snowflake', 'EDITDISTANCE', '(left, right, [max_distance])');
  add('snowflake', 'STRTOK', '(value, [delimiter], [part])');
  add('snowflake', 'REGEXP_SUBSTR_ALL', '(value, pattern, [start])');
  add('snowflake', 'RLIKE ILIKE', '(value, pattern)');
  add('snowflake', 'TIMEADD TIMESTAMPADD', '(unit, amount, value)');
  add('snowflake', 'TIMEDIFF', '(unit, start, end)');
  add(
    'snowflake',
    'TIMESTAMPNTZFROMPARTS TIMESTAMP_NTZ_FROM_PARTS',
    '(year, month, day, hour, minute, second, [nanosecond]) | (date, time)'
  );
  add(
    'snowflake',
    'TO_DATE TO_TIME TO_TIMESTAMP_NTZ TO_TIMESTAMP_LTZ TO_TIMESTAMP_TZ TO_VARCHAR',
    '(value, [format])'
  );
  both('snowflake', 'IDENTIFIER', '(object_name)');
  add('snowflake', 'TRY_TO_FILE', '(value, [relative_path])');
  add('snowflake', 'TRY_DECRYPT', '(encrypted, passphrase, [aad], [method])');
  add('snowflake', 'TRY_DECRYPT_RAW', '(encrypted, key, iv, [aad], [method], [tag])');
  add(
    'snowflake',
    'TRY_TO_DATE TRY_TO_TIME TRY_TO_TIMESTAMP TRY_TO_TIMESTAMP_NTZ TRY_TO_TIMESTAMP_LTZ TRY_TO_TIMESTAMP_TZ TRY_TO_BINARY',
    '(value, [format])'
  );
  add('snowflake', 'TRY_TO_BOOLEAN TRY_TO_DOUBLE', '(value)');
  add(
    'snowflake',
    'TO_DECIMAL TO_NUMERIC TRY_TO_NUMBER TRY_TO_DECIMAL TRY_TO_NUMERIC',
    '(value, [precision], [scale])'
  );
  add(
    'snowflake',
    'VECTOR_COSINE_SIMILARITY VECTOR_INNER_PRODUCT VECTOR_L1_DISTANCE VECTOR_L2_DISTANCE',
    '(left, right)'
  );
  add(
    'snowflake',
    'HEX_ENCODE HEX_DECODE_BINARY MD5_BINARY MD5_HEX MD5_NUMBER_LOWER64 MD5_NUMBER_UPPER64 SHA1_BINARY SHA1_HEX',
    '(value)'
  );
  add('snowflake', 'SHA2_BINARY SHA2_HEX', '(value, [bits])');
  table('snowflake', 'FLATTEN', '(INPUT => value)');
  table('snowflake', 'SPLIT_TO_TABLE STRTOK_SPLIT_TO_TABLE', '(value, delimiter)');
  table('snowflake', 'TABLE', '(table_function)');
  add('snowflake', 'LEN', '(value)');
  add('snowflake', 'ST_MAKEPOINT', '(longitude, latitude)');
  add('snowflake', 'TIME_SLICE', '(time, length, part, [start_or_end])');
  add('snowflake', 'TIME_FROM_PARTS TIMEFROMPARTS', '(hour, minute, second, [nanosecond])');
  add(
    'snowflake',
    'TIMESTAMP_FROM_PARTS TIMESTAMPFROMPARTS',
    '(year, month, day, hour, minute, second, [nanosecond], [time_zone]) | (date, time)'
  );
  add(
    'snowflake',
    'TIMESTAMP_LTZ_FROM_PARTS TIMESTAMPLTZFROMPARTS',
    '(year, month, day, hour, minute, second, [nanosecond])'
  );
  add(
    'snowflake',
    'TIMESTAMP_TZ_FROM_PARTS TIMESTAMPTZFROMPARTS',
    '(year, month, day, hour, minute, second, [nanosecond], [time_zone])'
  );
  add('snowflake', 'DATE_FROM_PARTS DATEFROMPARTS', '(year, month, day)');
  add('snowflake', 'DATE TO_DOUBLE TO_BINARY TO_DECFLOAT TRY_TO_DECFLOAT', '(value, [format])');
  add('snowflake', 'TO_ARRAY TO_BOOLEAN TO_VARIANT STRIP_NULL_VALUE IS_ARRAY', '(value)');
  add('snowflake', 'DAYNAME MONTHNAME YEAROFWEEK YEAROFWEEKISO', '(date)');
  add('snowflake', 'PREVIOUS_DAY', '(date, weekday)');
  add('snowflake', 'TRUNCATE', '(value, [scale_or_part])');
  add('snowflake', 'LOCALTIMESTAMP', '([precision])');
  add('snowflake', 'SYSTIMESTAMP', '()');
  add('snowflake', 'LAST_QUERY_ID', '([offset])');
  add(
    'snowflake',
    'CURRENT_ACCOUNT CURRENT_ACCOUNT_NAME CURRENT_AVAILABLE_ROLES CURRENT_CLIENT CURRENT_DATABASE CURRENT_IP_ADDRESS CURRENT_ORGANIZATION_NAME CURRENT_ORGANIZATION_USER CURRENT_REGION CURRENT_ROLE CURRENT_ROLE_TYPE CURRENT_SCHEMA CURRENT_SCHEMAS CURRENT_SECONDARY_ROLES CURRENT_SESSION CURRENT_STATEMENT CURRENT_TRANSACTION CURRENT_VERSION CURRENT_WAREHOUSE',
    '()'
  );
  add('snowflake', 'RANDOM', '([seed])');
  add('snowflake', 'RANDSTR', '(length, generator)');
  add('snowflake', 'NORMAL', '(mean, stddev, generator)');
  add('snowflake', 'UNIFORM', '(min, max, generator)');
  add('snowflake', 'ZIPF', '(s, n, generator)');
  add('snowflake', 'SEQ1 SEQ2 SEQ4 SEQ8', '([sign])');
  add('snowflake', 'UUID_STRING', '([namespace, name])');
  add('snowflake', 'ARRAY_CAT ARRAY_INTERSECTION', '(left, right)');
  add('snowflake', 'ARRAY_REMOVE_AT', '(array, position)');
  add('snowflake', 'ARRAY_REVERSE', '(array)');
  add('snowflake', 'ARRAY_POSITION', '(value, array)');
  add('snowflake', 'ARRAY_SLICE', '(array, from, to)');
  add('snowflake', 'ARRAY_SORT', '(array, [ascending], [nulls_first])');
  add('snowflake', 'FILTER TRANSFORM', '(array, lambda)');
  add('snowflake', 'REDUCE', '(array, initial, lambda)');
  add('snowflake', 'MAP_INSERT', '(map, key, value, [update])');
  add('snowflake', 'MAP_PICK MAP_DELETE', '(map, key, ...)');
  add('snowflake', 'MAP_KEYS MAP_SIZE', '(map)');
  add('snowflake', 'MAP_CAT', '(left, right)');
  add('snowflake', 'MAP_CONTAINS_KEY', '(key, map)');
  add('snowflake', 'JSON_EXTRACT_PATH_TEXT', '(json, path)');
  add('snowflake', 'CHECK_JSON CHECK_XML', '(value)');
  add('snowflake', 'PARSE_XML', '(xml, [disable_auto_convert])');
  add('snowflake', 'XMLGET', '(object, tag, [instance])');
  add('snowflake', 'PARSE_IP', '(value, type, [permissive])');
  add('snowflake', 'PARSE_URL', '(value, [permissive])');
  add('snowflake', 'SEARCH', '(data, query, [ANALYZER => name], [SEARCH_MODE => mode])');
  add('snowflake', 'SEARCH_IP', '(data, query)');
  add('snowflake', 'CHARINDEX', '(substring, value, [start])');
  add('snowflake', 'COLLATION SOUNDEX_P123 RTRIMMED_LENGTH', '(value)');
  add('snowflake', 'INSERT', '(value, position, length, replacement)');
  add('snowflake', 'STRTOK_TO_ARRAY', '(value, [delimiter])');
  add('snowflake', 'ENDSWITH STARTSWITH', '(value, substring)');
  add('snowflake', 'JAROWINKLER_SIMILARITY', '(left, right)');
  add('snowflake', 'SYS_CONNECT_BY_PATH', '(value, delimiter)');
  add(
    'snowflake',
    'REGEXP_EXTRACT_ALL',
    '(value, pattern, [start], [occurrence], [parameters], [group])'
  );
  add('snowflake', 'BASE64_ENCODE', '(value, [max_line_length], [alphabet])');
  add(
    'snowflake',
    'BASE64_DECODE_BINARY BASE64_DECODE_STRING TRY_BASE64_DECODE_BINARY TRY_BASE64_DECODE_STRING',
    '(value, [alphabet])'
  );
  add('snowflake', 'HEX_DECODE_STRING TRY_HEX_DECODE_BINARY TRY_HEX_DECODE_STRING', '(value)');
  add('snowflake', 'COMPRESS DECOMPRESS_BINARY DECOMPRESS_STRING', '(value, method)');
  add('snowflake', 'SHA2', '(value, [bits])');
  add('snowflake', 'ENCRYPT DECRYPT', '(value, passphrase, [aad], [method])');
  add('snowflake', 'ENCRYPT_RAW', '(value, key, iv, [aad], [method])');
  add('snowflake', 'DECRYPT_RAW', '(encrypted, key, iv, [aad], [method], [tag])');
  add('snowflake', 'IFNULL EQUAL_NULL BOOLAND BOOLOR', '(left, right)');
  add('snowflake', 'BOOLNOT FACTORIAL', '(value)');
  add('snowflake', 'POW', '(base, exponent)');
  add('snowflake', 'WIDTH_BUCKET', '(value, min, max, buckets)');
  add('snowflake', 'GETBIT', '(value, position)');
  add('snowflake', 'ST_DISTANCE', '(left, right)');
  add('snowflake', 'REGR_VALX REGR_VALY', '(y, x)');
  add('snowflake', 'BITMAP_BUCKET_NUMBER BITMAP_BIT_POSITION', '(value)');
  add('snowflake', 'BITMAP_COUNT', '(bitmap)');
  agg('snowflake', 'BITMAP_CONSTRUCT_AGG', '(position)');
  agg('snowflake', 'BITMAP_OR_AGG', '(bitmap)');
  agg('snowflake', 'VARIANCE_POP VARIANCE_SAMP BOOLAND_AGG BOOLOR_AGG BOOLXOR_AGG', '(value)');
  agg('snowflake', 'GROUPING_ID', '(expression, ...)');
  agg('snowflake', 'HASH_AGG HLL APPROX_COUNT_DISTINCT', '(expression, ... | *)');
  agg('snowflake', 'MINHASH', '(k, expression, ... | *)');
  agg('snowflake', 'MINHASH_COMBINE APPROXIMATE_SIMILARITY APPROXIMATE_JACCARD_INDEX', '(state)');
  agg('snowflake', 'APPROX_PERCENTILE_ACCUMULATE', '(value)');
  agg('snowflake', 'APPROX_PERCENTILE_COMBINE', '(state)');
  add('snowflake', 'APPROX_PERCENTILE_ESTIMATE', '(state, percentile)');
  add('snowflake', 'APPROX_TOP_K_ESTIMATE', '(state, [k])');
  add('snowflake', 'TO_FILE', '(file_url | stage, relative_path | metadata)');
  add('snowflake', 'BUILD_SCOPED_FILE_URL', '(@stage, relative_path, [use_privatelink_host])');
  add('snowflake', 'AI_CLASSIFY', '(input, categories, [config], [return_error_details])');
  agg('snowflake', 'AI_AGG', '(expression, instruction)');
  agg('snowflake', 'AI_SUMMARIZE_AGG', '(expression)');
  table('snowflake', 'GENERATOR', '([ROWCOUNT => count], [TIMELIMIT => seconds])');
  table(
    'snowflake',
    'INFER_SCHEMA',
    '(LOCATION => stage, FILE_FORMAT => format, [FILES => files])'
  );
  table('snowflake', 'RESULT_SCAN', '([query_id_or_index])');
}
