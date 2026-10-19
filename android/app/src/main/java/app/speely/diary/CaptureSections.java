package app.speely.diary;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Text framing only, matching domain/extraction/extraction-batch.ts extractionSections. */
final class CaptureSections {
    private static boolean blank(String value){return value.matches("[\\s\\p{Z}\\uFEFF]*");}
    static List<String> split(String raw){
        if(raw==null||raw.length()>12000||blank(raw))throw new IllegalArgumentException("Invalid source length");
        List<String> parts=new ArrayList<>();
        Matcher paragraphs=Pattern.compile("(?s).*?(?:\\r?\\n[ \\t]*\\r?\\n|$)").matcher(raw);
        while(paragraphs.find()){
            String paragraph=paragraphs.group();if(paragraph.isEmpty())continue;
            if(paragraph.length()<=600){parts.add(paragraph);continue;}
            Matcher lines=Pattern.compile("[^\\n]*\\n|[^\\n]+$").matcher(paragraph);String part="";
            while(lines.find()){
                String line=lines.group();if(line.length()>600)throw new IllegalArgumentException("Line too long");
                if(!part.isEmpty()&&part.length()+line.length()>600){parts.add(part);part="";}
                part+=line;
            }
            if(!part.isEmpty())parts.add(part);
        }
        List<String> compact=new ArrayList<>();
        for(String part:parts){if(blank(part)&&!compact.isEmpty()){int last=compact.size()-1;compact.set(last,compact.get(last)+part);}else compact.add(part);}
        if(compact.size()>1&&blank(compact.get(0))){compact.set(1,compact.get(0)+compact.get(1));compact.remove(0);}
        if(compact.size()>40)throw new IllegalArgumentException("Too many sections");
        return compact;
    }
}
