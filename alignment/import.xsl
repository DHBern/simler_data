<?xml version="1.0" encoding="UTF-8"?>
<!--
  Generate LERA import files from the edition's TEI.

      java -jar saxon-he-12.9.jar -it -xsl:alignment/import.xsl ids=n69

  One file per poem and witness, because LERA imports one document per witness.
  What LERA is given decides what its apparatus can be: page furniture aligned
  against verse is an apparatus entry that means nothing, and it cannot be
  filtered out afterwards. So the text is cleaned here - see mode "text" below
  and README.md, "The witness files".

  Every line gets an xml:id prefixed with the siglum. LERA prints it in the
  segment watermark of its export, which is the only way from an alignment back
  to the encoded text; the prefix keeps two witnesses apart, since LERA prints
  an id shared by two witnesses only once.
-->
<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:tei="http://www.tei-c.org/ns/1.0" xmlns:xs="http://www.w3.org/2001/XMLSchema"
    xmlns:map="http://www.w3.org/2005/xpath-functions/map"
    xmlns="http://www.tei-c.org/ns/1.0" exclude-result-prefixes="#all" expand-text="yes">

  <xsl:output method="xml" indent="yes" encoding="UTF-8"/>

  <!-- Space-separated poem ids; empty selects every id with $min-witnesses witnesses -->
  <xsl:param name="ids" as="xs:string" select="''"/>
  <!-- Set to put all selected poems into ONE document per witness, e.g. a whole part -->
  <xsl:param name="bundle" as="xs:string" select="''"/>
  <!-- Space-separated sigla; empty takes every witness that has the poem -->
  <xsl:param name="witnesses" as="xs:string" select="''"/>
  <xsl:param name="min-witnesses" as="xs:integer" select="2"/>
  <xsl:param name="src" as="xs:string" select="resolve-uri('../webdav/data/sources/tei/', static-base-uri())"/>
  <xsl:param name="out" as="xs:string" select="resolve-uri('import/', static-base-uri())"/>
  <!-- C_1663_Teil-* and C_1663_Anhang are a normalised variant of C_1663_dok -->
  <xsl:param name="exclude" as="xs:string" select="'^C_1663_(Teil|Anhang)'"/>
  <xsl:param name="mode" as="xs:string" select="'clean'"/>          <!-- clean | verbatim -->
  <xsl:param name="choice" as="xs:string" select="'sic'"/>          <!-- sic | corr -->
  <xsl:param name="extras" as="xs:string" select="resolve-uri('import-extras.xml', static-base-uri())"/>
  <!-- Refresh the worklist without rewriting every import file -->
  <xsl:param name="index-only" as="xs:string" select="'no'"/>

  <xsl:variable name="docs" as="document-node()*"
      select="collection($src || '?select=*.xml')[not(matches(tei:file(.), $exclude))]"/>

  <xsl:variable name="extra" as="element()?"
      select="if (doc-available($extras)) then doc($extras)/extras else ()"/>

  <xsl:key name="by-id" match="*[@xml:id]" use="@xml:id"/>
  <xsl:key name="div-by-id" match="tei:text//tei:div[@xml:id]" use="@xml:id"/>

  <!-- Elements whose content is not text: page furniture, commentary, pictures -->
  <xsl:variable name="dropped" as="xs:string+"
      select="('note', 'anchor', 'fw', 'pb', 'cb', 'milestone', 'figure', 'graphic', 'del')"/>

  <!-- Marks a word broken across print lines; removed once the halves are closed up -->
  <xsl:variable name="joint" as="xs:string" select="'&#xE000;'"/>
  <xsl:variable name="hyphens" as="xs:string" select="'-&#xAD;&#x2010;&#x2011;&#x2013;&#x2043;&#x2E17;='"/>

  <!-- ==================================================================== -->
  <!-- Sources                                                              -->
  <!-- ==================================================================== -->

  <xsl:function name="tei:file" as="xs:string">                     <!-- 'A_1648.xml' -->
    <xsl:param name="node" as="node()"/>
    <xsl:sequence select="tokenize(base-uri($node), '/')[last()]"/>
  </xsl:function>

  <xsl:function name="tei:stem" as="xs:string">                     <!-- 'A_1648' -->
    <xsl:param name="node" as="node()"/>
    <xsl:sequence select="replace(tei:file($node), '\.xml$', '')"/>
  </xsl:function>

  <!-- The file name up to the first '_', unless the extras file overrides it -->
  <xsl:function name="tei:siglum" as="xs:string">
    <xsl:param name="node" as="node()"/>
    <xsl:variable name="named" select="$extra/witness[@file = tei:file($node)]/@siglum"/>
    <xsl:sequence select="if ($named) then string($named)
                          else substring-before(tei:stem($node) || '_', '_')"/>
  </xsl:function>

  <!-- Fold the spellings a head may differ in, so extras can be typed plainly -->
  <xsl:function name="tei:norm" as="xs:string">
    <xsl:param name="text" as="xs:string?"/>
    <xsl:sequence select="normalize-space(lower-case(translate(
        normalize-unicode(string($text), 'NFD'),
        '&#x017F;&#xA75B;&#x0364;&#x0366;&#x0303;&#x0308;&#x0301;&#x0300;', 'sr')))"/>
  </xsl:function>

  <!-- The divs a poem id stands for: those carrying the id, plus what extras adds -->
  <xsl:function name="tei:sources" as="element(tei:div)*">
    <xsl:param name="id" as="xs:string"/>
    <xsl:variable name="found" select="$docs ! key('div-by-id', $id, .)"/>
    <xsl:variable name="named" as="element(tei:div)*">
      <xsl:for-each select="$extra/source[@poem = $id]">
        <xsl:variable name="spec" select="."/>
        <xsl:sequence select="$docs[tei:file(.) = $spec/@file]//tei:text//tei:div[tei:head]
            [starts-with(tei:norm(string(tei:head[1])), tei:norm($spec/@head-starts))]"/>
      </xsl:for-each>
    </xsl:variable>
    <xsl:sequence select="$found | $named"/>
  </xsl:function>

  <xsl:function name="tei:selected" as="element(tei:div)*">
    <xsl:param name="id" as="xs:string"/>
    <xsl:variable name="chosen" select="tokenize(normalize-space($witnesses), ' ')[.]"/>
    <xsl:sequence select="tei:sources($id)[empty($chosen) or tei:siglum(.) = $chosen]"/>
  </xsl:function>

  <!-- A unit is the innermost div carrying text: a poem, a psalm, a dedication.
       The same rule the preview uses for a citable reading unit. LERA marks a
       head in its export, which is how a consumer finds the poem boundaries in
       a document spanning many of them.

       Two kinds of division are not units. A stanza belongs to its poem - D
       encodes every stanza as its own `stanza-div`, and taking those as units
       would give D a unit (and a heading) per stanza where C has one per poem.
       A `music` division holds the notated voices, which repeat the first
       stanza once per voice: in A's Einigkeit that is the same four lines four
       times over, aligned against the poem itself. -->
  <xsl:variable name="not-a-unit" as="xs:string+" select="('stanza-div', 'music')"/>

  <!-- A part-book voice. A and B wrap the four voices in a `music` division, D
       and C set them as plain divisions beside one - 377 of them in D - so the
       heading is what both encodings have in common. -->
  <xsl:variable name="voice" as="xs:string"
      select="'^([ivxlc]+\.?\s*)?(cantus|discantus|altus|tenor|bas[si]s|bassus|quinta|sexta|vagans)'"/>

  <xsl:function name="tei:is-voice" as="xs:boolean">
    <xsl:param name="div" as="element(tei:div)"/>
    <xsl:sequence select="matches(tei:norm(string($div/tei:head[1])), $voice)"/>
  </xsl:function>

  <!-- The divisions that could be a unit: this one and those inside it, leaving
       out notated music, a voice's part and a stanza. -->
  <xsl:function name="tei:candidates" as="element(tei:div)*">
    <xsl:param name="div" as="element(tei:div)"/>
    <xsl:sequence select="($div | $div//tei:div)
        [not(@type = $not-a-unit)]
        [not(tei:is-voice(.))]
        [empty(ancestor::tei:div[@type = 'music' or tei:is-voice(.)])]
        [descendant::tei:l | descendant::tei:p]"/>
  </xsl:function>

  <!-- Every candidate is a unit, and each takes the lines that are its own (see
       `tei:unit-lines`). Taking only the innermost dropped whatever stood
       outside an inner division - 1121 lines in the corpus, 753 of them in B's
       `n13` and 297 in C's `n265`, which is most of that poem. -->
  <xsl:function name="tei:units" as="element(tei:div)*">
    <xsl:param name="div" as="element(tei:div)"/>
    <xsl:sequence select="tei:candidates($div)"/>
  </xsl:function>

  <!-- ==================================================================== -->
  <!-- Text                                                                 -->
  <!-- ==================================================================== -->

  <xsl:mode name="text" on-no-match="shallow-skip"/>

  <xsl:template match="text()" mode="text">
    <xsl:value-of select="."/>
  </xsl:template>

  <xsl:template match="*[local-name() = $dropped]" mode="text"/>

  <!-- A line break inside a word: the halves belong together -->
  <xsl:template match="tei:lb[@break = 'no']" mode="text">
    <xsl:value-of select="$joint"/>
  </xsl:template>

  <!-- A number set flush against a word (D's `<num>6</num>Wird`) is a word of its own -->
  <xsl:template match="tei:num" mode="text">
    <xsl:apply-templates mode="text"/>
    <xsl:if test="following-sibling::node()[1][self::text()][matches(., '^\p{L}')]">
      <xsl:text> </xsl:text>
    </xsl:if>
  </xsl:template>

  <!-- Any other line break separates words -->
  <xsl:template match="tei:lb" mode="text">
    <xsl:text> </xsl:text>
  </xsl:template>

  <!-- The printed form is what varies between two prints, so sic is the default -->
  <xsl:template match="tei:choice" mode="text">
    <xsl:variable name="branch" select="if ($choice = 'corr')
        then (tei:corr, tei:expan, tei:reg)[1] else (tei:sic, tei:abbr, tei:orig)[1]"/>
    <xsl:apply-templates select="($branch, *[1])[1]" mode="text"/>
  </xsl:template>

  <!-- The readable text of one element, furniture removed and broken words closed
       up. A turn-over the print opens with '(' loses the bracket too: it is a
       typesetter's signal, and joining without removing it spells 'erlan(gen'. -->
  <xsl:function name="tei:flat" as="xs:string">
    <xsl:param name="node" as="node()?"/>
    <xsl:variable name="raw">
      <xsl:apply-templates select="$node" mode="text"/>
    </xsl:variable>
    <xsl:sequence select="normalize-space(replace(string($raw),
        '\s*[' || $hyphens || ']?\s*' || $joint || '\s*[(\[]?', ''))"/>
  </xsl:function>

  <!-- The lines of one unit, split lines rejoined.

       A word broken across two print lines is encoded as two <l> linked by
       @next/@prev; collating them separately produces two half-word variants
       where there is no variant at all. @next is followed across the whole
       document, because the continuation is sometimes encoded outside the
       poem's own div. -->
  <xsl:function name="tei:unit-lines" as="map(*)*">
    <xsl:param name="unit" as="element(tei:div)"/>
    <xsl:variable name="deeper" select="tei:candidates($unit) except $unit"/>
    <xsl:for-each select="$unit//(tei:l | tei:p)[empty(ancestor::*[local-name() = $dropped])]
                                                [empty(ancestor::tei:div[@type = 'music' or tei:is-voice(.)])]
                                                [empty(ancestor::tei:div intersect $deeper)]">
      <xsl:variable name="previous"
          select="key('by-id', substring-after(@prev, '#'), root(.))[self::tei:l]"/>
      <xsl:if test="self::tei:p or empty($previous)">
        <xsl:variable name="text" select="tei:join(tei:chain(., 1) ! tei:flat(.))"/>
        <xsl:variable name="stanza" select="(ancestor::tei:lg, ancestor::tei:div[@type = 'stanza-div'])[last()]"/>
        <xsl:if test="$text ne ''">
          <xsl:sequence select="map { 'name': local-name(), 'text': $text, 'node': .,
                                      'stanza': string(generate-id($stanza)),
                                      'n': string($stanza/@n) }"/>
        </xsl:if>
      </xsl:if>
    </xsl:for-each>
  </xsl:function>

  <xsl:function name="tei:chain" as="element()*">
    <xsl:param name="line" as="element()"/>
    <xsl:param name="depth" as="xs:integer"/>
    <xsl:sequence select="$line"/>
    <xsl:variable name="next"
        select="key('by-id', substring-after($line/@next, '#'), root($line))[self::tei:l][1]"/>
    <xsl:if test="exists($next) and $depth lt 8">
      <xsl:sequence select="tei:chain($next, $depth + 1)"/>
    </xsl:if>
  </xsl:function>

  <!-- Close up a line assembled from several elements: a trailing hyphen means
       the break fell inside a word, otherwise it fell between words. -->
  <xsl:function name="tei:join" as="xs:string">
    <xsl:param name="parts" as="xs:string*"/>
    <xsl:iterate select="$parts">
      <xsl:param name="joined" as="xs:string" select="''"/>
      <xsl:on-completion select="normalize-space($joined)"/>
      <xsl:next-iteration>
        <xsl:with-param name="joined" select="
            if ($joined eq '') then string(.)
            else if (contains($hyphens, substring($joined, string-length($joined))))
                 then substring($joined, 1, string-length($joined) - 1) || replace(., '^[(\[]', '')
                 else $joined || ' ' || ."/>
      </xsl:next-iteration>
    </xsl:iterate>
  </xsl:function>

  <!-- ==================================================================== -->
  <!-- Output                                                               -->
  <!-- ==================================================================== -->

  <xsl:template name="xsl:initial-template">
    <xsl:variable name="wanted" select="tokenize(normalize-space($ids), ' ')[.]"/>
    <xsl:variable name="every" select="distinct-values((
        $docs//tei:text//tei:div/@xml:id ! string(), $extra/source/@poem ! string()))"/>
    <xsl:variable name="selected" as="xs:string*" select="
        if (exists($wanted)) then $wanted
        else $every[count(distinct-values(tei:sources(.) ! tei:file(.))) ge $min-witnesses]"/>

    <xsl:call-template name="report">
      <xsl:with-param name="wanted" select="$wanted"/>
      <xsl:with-param name="selected" select="$selected"/>
    </xsl:call-template>

    <xsl:choose>
      <xsl:when test="$index-only eq 'yes'"/>
      <!-- One document per witness, holding every selected poem -->
      <xsl:when test="$bundle ne ''">
        <xsl:for-each-group select="$selected ! tei:selected(.)" group-by="tei:file(.)">
          <xsl:call-template name="document">
            <xsl:with-param name="label" select="$bundle"/>
            <xsl:with-param name="folder" select="$bundle"/>
            <xsl:with-param name="divs" select="current-group()"/>
          </xsl:call-template>
        </xsl:for-each-group>
      </xsl:when>
      <!-- One document per poem and witness -->
      <xsl:otherwise>
        <xsl:for-each select="$selected">
          <xsl:variable name="id" select="."/>
          <xsl:for-each-group select="tei:selected($id)" group-by="tei:file(.)">
            <xsl:if test="count(current-group()) gt 1">
              <xsl:message>! {$id}: {count(current-group())} divs in {tei:stem(.)}, all of them used</xsl:message>
            </xsl:if>
            <xsl:call-template name="document">
              <xsl:with-param name="label" select="$id"/>
              <xsl:with-param name="folder" select="$id"/>
              <xsl:with-param name="divs" select="current-group()"/>
            </xsl:call-template>
          </xsl:for-each-group>
        </xsl:for-each>
      </xsl:otherwise>
    </xsl:choose>

    <xsl:if test="empty($wanted)">
      <xsl:call-template name="index">
        <xsl:with-param name="every" select="$every"/>
      </xsl:call-template>
    </xsl:if>
  </xsl:template>

  <xsl:template name="document">
    <xsl:param name="label" as="xs:string"/>
    <xsl:param name="folder" as="xs:string"/>
    <xsl:param name="divs" as="element(tei:div)+"/>

    <xsl:variable name="siglum" select="tei:siglum($divs[1])"/>
    <xsl:variable name="stem" select="tei:stem($divs[1])"/>
    <xsl:variable name="units" as="map(*)*" select="
        for $div in $divs, $unit in tei:units($div)
        return map { 'poem': ($div/@xml:id ! string(), $label)[1],
                     'head': tei:flat($unit/tei:head[1]),
                     'lines': tei:unit-lines($unit) }"/>

    <!-- A witness whose poem is notated music only has nothing to align, and a
         file with no lines would align as a witness missing everywhere. -->
    <xsl:if test="empty($units ! ?lines)">
      <xsl:message>! {$label} in {$stem}: no text outside notated music, not imported</xsl:message>
    </xsl:if>
    <xsl:if test="exists($units ! ?lines)">

    <!-- Where each imported line stands among the `l` of its division, so the
         preview can point a synopsis row at the line in the rendered edition.
         The position is what both sides can count: the renderer emits one
         element per `l`, while the ids here skip what LERA must not see.
         It goes beside the poem folders, not into them: what is in `n69/` is
         what a HiWi uploads, and this is for the preview alone. -->
    <xsl:if test="$mode ne 'verbatim'">
      <xsl:variable name="order" as="xs:string*" select="$divs//tei:l ! generate-id(.)"/>
      <xsl:variable name="stanzas" as="xs:string*" select="distinct-values($units ! ?lines ! ?stanza)[. ne '']"/>
      <xsl:result-document href="{$out}lines/{$label}-{$stem}.csv"
                           method="text" encoding="UTF-8">
        <xsl:text>id,line,stanza&#10;</xsl:text>
        <xsl:for-each select="$units ! ?lines">
          <xsl:value-of select="$siglum || '-l' || format-number(position(), '0000') || ',' ||
              string-join(index-of($order, generate-id(?node)) ! string(.)) || ',' ||
              string-join(index-of($stanzas, string(?stanza)) ! string(.)) || '&#10;'"/>
        </xsl:for-each>
      </xsl:result-document>
    </xsl:if>

    <xsl:result-document href="{$out}{$folder}/{$label}-{$stem}.xml">
      <TEI>
        <teiHeader>
          <fileDesc>
            <titleStmt>
              <title>{$label} · {$stem}</title>
            </titleStmt>
            <publicationStmt>
              <p>LERA-Importdatei, erzeugt von import.xsl — nicht von Hand ändern.</p>
            </publicationStmt>
            <sourceDesc>
              <bibl>
                <abbr>{$siglum}</abbr>
                <ptr target="{tei:file($divs[1])}"/>
              </bibl>
            </sourceDesc>
          </fileDesc>
        </teiHeader>
        <text>
          <body>
            <xsl:choose>
              <xsl:when test="$mode eq 'verbatim'">
                <xsl:apply-templates select="$divs" mode="copy"/>
              </xsl:when>
              <xsl:otherwise>
                <xsl:iterate select="$units[exists(?lines)]">
                  <xsl:param name="u" as="xs:integer" select="0"/>
                  <xsl:param name="n" as="xs:integer" select="0"/>
                  <xsl:variable name="unit" select="."/>
                  <div type="poem" n="{$u + 1}" corresp="#{$unit?poem}"
                       xml:id="{$siglum}-u{format-number($u + 1, '000')}">
                    <xsl:if test="$unit?head ne ''">
                      <!-- The head is a segment of its own in LERA, and an id is
                           what anchors a segment back to the text. -->
                      <head xml:id="{$siglum}-h{format-number($u + 1, '000')}">{$unit?head}</head>
                    </xsl:if>
                    <xsl:for-each-group group-adjacent="?name" select="
                        for $i in 1 to count($unit?lines)
                        return map:put($unit?lines[$i], 'id',
                                       $siglum || '-l' || format-number($n + $i, '0000'))">
                      <xsl:choose>
                        <xsl:when test="current-grouping-key() eq 'l'">
                          <!-- LERA's poem segmentation reads `lg` and `l`: the poem is
                               one `lg`, each stanza another, as the source divides it.
                               A stanza number stays an attribute rather than becoming a
                               `head`, because only D prints one, and as text it would
                               collate against another witness's verse. -->
                          <lg type="poem">
                            <xsl:for-each-group select="current-group()" group-adjacent="?stanza">
                              <lg n="{(current-group()[1]?n[. ne ''], string(position()))[1]}">
                                <xsl:for-each select="current-group()">
                                  <l xml:id="{?id}">{?text}</l>
                                </xsl:for-each>
                              </lg>
                            </xsl:for-each-group>
                          </lg>
                        </xsl:when>
                        <xsl:otherwise>
                          <xsl:for-each select="current-group()">
                            <p xml:id="{?id}">{?text}</p>
                          </xsl:for-each>
                        </xsl:otherwise>
                      </xsl:choose>
                      </xsl:for-each-group>
                  </div>
                  <xsl:next-iteration>
                    <xsl:with-param name="u" select="$u + 1"/>
                    <xsl:with-param name="n" select="$n + count($unit?lines)"/>
                  </xsl:next-iteration>
                </xsl:iterate>
              </xsl:otherwise>
            </xsl:choose>
          </body>
        </text>
      </TEI>
    </xsl:result-document>
    </xsl:if>
  </xsl:template>

  <xsl:mode name="copy" on-no-match="shallow-copy"/>

  <!-- What an editor should look at before importing -->
  <xsl:template name="report">
    <xsl:param name="wanted" as="xs:string*"/>
    <xsl:param name="selected" as="xs:string*"/>
    <xsl:for-each select="$wanted[empty(tei:sources(.))]">
      <xsl:message>! {.}: no div with this xml:id, and nothing in the extras file</xsl:message>
    </xsl:for-each>
    <xsl:for-each select="$docs">
      <xsl:for-each-group select=".//tei:text//tei:div[@xml:id]" group-by="@xml:id">
        <xsl:if test="count(current-group()) gt 1">
          <xsl:message>! duplicate xml:id {current-grouping-key()} in {tei:stem(.)}: {count(current-group())} divs</xsl:message>
        </xsl:if>
      </xsl:for-each-group>
    </xsl:for-each>
    <!-- An id that is another witness's id without its 'n': D has a div 13
         where B and C have n13, which silently splits one poem into two. -->
    <xsl:for-each select="$docs//tei:text//tei:div/@xml:id[not(starts-with(., 'n'))]">
      <xsl:variable name="id" select="string(.)"/>
      <xsl:variable name="stem" select="tei:stem(.)"/>
      <xsl:if test="exists($docs ! key('div-by-id', 'n' || $id, .))">
        <xsl:message>! id {$id} in {$stem} looks like n{$id}, which other witnesses carry</xsl:message>
      </xsl:if>
    </xsl:for-each>
    <xsl:message>{count($selected)} poem(s) selected{if ($bundle ne '') then ', bundled as ' || $bundle else ''}</xsl:message>
  </xsl:template>

  <!-- The worklist: every id in the corpus, whether alignable or not -->
  <xsl:template name="index">
    <xsl:param name="every" as="xs:string*"/>
    <xsl:result-document href="{$out}index.csv" method="text" encoding="UTF-8">
      <xsl:text>id,witnesses,sigla,units,lines,head&#10;</xsl:text>
      <xsl:for-each select="sort($every)">
        <xsl:variable name="divs" select="tei:sources(.)"/>
        <xsl:variable name="units" select="$divs ! tei:units(.)"/>
        <xsl:variable name="head" select="($units ! tei:flat(tei:head[1]))[. ne ''][1]"/>
        <xsl:value-of select="string-join((
            ., string(count(distinct-values($divs ! tei:file(.)))),
            '&quot;' || string-join(distinct-values($divs ! tei:siglum(.)), ' ') || '&quot;',
            string(count($units)),
            string(count($units ! tei:unit-lines(.))),
            '&quot;' || replace(($head, '')[1], '&quot;', '&quot;&quot;') || '&quot;'), ',')"/>
        <xsl:text>&#10;</xsl:text>
      </xsl:for-each>
    </xsl:result-document>
  </xsl:template>

</xsl:stylesheet>
