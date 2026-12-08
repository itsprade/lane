-- Pastel candy palette: move projects still on the old default colours to their new equivalents.
UPDATE `projects` SET `color` = CASE `color`
  WHEN '#B48CF2' THEN '#C3AEFF'
  WHEN '#4EA7FC' THEN '#86C8FF'
  WHEN '#4CB782' THEN '#86E3B4'
  WHEN '#E8A23A' THEN '#FFC27A'
  WHEN '#E0A6D8' THEN '#FF9EC4'
  WHEN '#9CCBFD' THEN '#8EE3E0'
  WHEN '#F2994A' THEN '#FFAE9E'
  WHEN '#7FD8F5' THEN '#D7E58A'
  ELSE `color` END;
